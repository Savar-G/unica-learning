import { quickRenderer, type Rec, recs, freshTag, levelOf, importedLevel, writeOf } from "./freeze-contract.fixtures";
import { describe, expect, it } from "vitest";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { freezeLevel } from "./freeze-level";
import { approveAll, editSheet, fullLevelDraft, QUICK_FREEZE, SENTINEL, sheetIdOf, STORY_AT, TEST_ROWS, withSentinelNotes } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { memoryBankStore } from "./memory-store";
import { approvalProblems, freezeItems, reviewItem } from "./reviews";
import { displayCode, frontPage, hashOf, manifestHash, snapshotItems, withDisplayCodes } from "./snapshot-items";
import { readBookSnapshot, readSnapshot, readSnapshotGroup } from "./snapshot-read";
import { testReport } from "./test-topics";
import { fakeBankSupabase, withExtraQuestions } from "./store.fixtures";
import { supabaseBankStore } from "./supabase-store";
import type { ReviewDecision, SnapshotItemKind } from "./types";

describe("snapshot reads past the PostgREST row cap", () => {
  it("keeps snapshots in request order across an item page and a second ID batch", async () => {
    const fake = fakeBankSupabase();
    const draft = withExtraQuestions(fullLevelDraft(freshTag(), { topics: 2 }), 70, "extra", { named: true });
    const imported = await importDraft(draft, fake.memory);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    await approveAll(fake.memory, levelOf(draft));
    const rows = await fake.memory.readLevel(levelOf(draft));
    const ids: string[] = [];
    for (let version = 1; version <= 17; version++) {
      const written = await fake.memory.writeSnapshot(writeOf(rows, version));
      if (!written.ok) throw new Error(written.problem);
      ids.push(written.snapshotId);
    }
    ids.reverse();
    const group = await readSnapshotGroup(supabaseBankStore(fake.db), ids);
    expect(fake.calls.filter(call => call === "GET /rest/v1/bank_snapshot_items?0")).toHaveLength(2);
    expect(fake.calls).toContain("GET /rest/v1/bank_snapshot_items?1000");
    expect(group).toEqual(await Promise.all(ids.map(id => readSnapshot(fake.memory, id))));
  });

  it("reads a snapshot of more than 1,000 items whole and for one book, with a question from the second page", async () => {
    const fake = fakeBankSupabase();
    const store = supabaseBankStore(fake.db);
    const draft = withExtraQuestions(fullLevelDraft(freshTag(), { topics: 2 }), 1000, "extra", { named: true });
    const imported = await importDraft(draft, store);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const levelId = levelOf(draft);
    await approveAll(store, levelId);
    const write = writeOf(await store.readLevel(levelId), 1);
    expect(write.items.length).toBeGreaterThan(1000);
    const written = await store.writeSnapshot(write);
    if (!written.ok) throw new Error(written.problem);
    fake.calls.length = 0;
    const whole = await readSnapshot(store, written.snapshotId);
    if (!whole.ok) throw new Error(whole.problem);
    expect(recs(whole.snapshot.questions).map((q) => q.id)).toContain("extra-1000");
    const sheetId = String(recs(draft.sheets)[0].id);
    const part = await readBookSnapshot(store, written.snapshotId, [sheetId]);
    if (!part.ok) throw new Error(part.problem);
    expect(recs(part.snapshot.questions)).toHaveLength(recs(whole.snapshot.questions).length);
    expect(recs(part.snapshot.questions).map((q) => q.id)).toContain("extra-1000");
    expect(part.whole).toEqual({ id: write.name, hash: write.contentHash, partHash: hashOf(part.snapshot) });
    expect(fake.calls.filter((call) => call.startsWith("GET /rest/v1/bank_snapshot_items?1000"))).toHaveLength(3);

    expect(await readSnapshotGroup(store, [written.snapshotId])).toEqual([whole]);

    fake.calls.length = 0;
    const stop = new AbortController();
    fake.onRequest = (call) => { if (call.startsWith("GET /rest/v1/bank_snapshot_items")) stop.abort(); };
    await expect(store.readSnapshotItems(written.snapshotId, undefined, stop.signal)).rejects.toThrow();
    expect(fake.calls.filter((call) => call.startsWith("GET /rest/v1/bank_snapshot_items"))).toHaveLength(1);
  }, 120_000);
});

describe("the checks of a freeze", () => {
  it("refuses a level of 19 topics in plain words, before anything is drawn", async () => {
    const store = memoryBankStore();
    const draft = await importedLevel(store, freshTag(), { topics: 19 });
    const renderer = fakeRenderer();
    expect(await freezeLevel(store, levelOf(draft), { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE })).toEqual({ ok: false, problems: ["The level has 19 topics and a full level has 20."] });
    expect(renderer.drawn.render).toEqual([]);
  });

  it("refuses a reference to a question that the level does not have", async () => {
    const store = memoryBankStore();
    const tag = freshTag();
    const draft = await importedLevel(store, tag);
    await editSheet(store, levelOf(draft), sheetIdOf(tag, STORY_AT.topic, STORY_AT.sheet), (content) => {
      ((content.front as Rec).rows as Rec[])[0].limits = { questions: ["no-such-question"] };
    });
    await approveAll(store, levelOf(draft));
    const result = await freezeLevel(store, levelOf(draft), { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    expect(result.ok ? "" : result.problems.join("\n")).toMatch(/no-such-question/);
  });

  it("refuses a row that is easier than the row above it", async () => {
    const store = memoryBankStore();
    const tag = freshTag();
    const draft = await importedLevel(store, tag);
    const id = sheetIdOf(tag, 5, 5);
    const mul = recs(draft.sheets)[0].front as Rec;
    await editSheet(store, levelOf(draft), id, (content) => {
      const [noCarry] = recs(mul.rows);
      const oneCarry = recs(((recs(fullLevelDraft(tag).sheets)[0].back as Rec).rows))[0];
      (content.front as Rec).rows = [{ ...oneCarry, id: "harder", items: 1 }, { ...noCarry, id: "easier", items: 1 }].map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "basis")));
    });
    await approveAll(store, levelOf(draft));
    const result = await freezeLevel(store, levelOf(draft), { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    expect(result.ok ? [] : result.problems).toContain(`Sheet "${id}", front side, row "easier": this row is easier than the row above it.`);
  });

  it("refuses a level name that is not a level, a missing level and a freeze with no person", async () => {
    const store = memoryBankStore();
    const draft = await importedLevel(store, freshTag());
    const options = { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE };
    expect(await freezeLevel(store, "synth-test-none", options)).toEqual({ ok: false, problems: ['There is no bank level "synth-test-none".'] });
    expect(await freezeLevel(store, levelOf(draft), { ...options, frozenBy: " " })).toMatchObject({ ok: false });
    const level = store.tables.levels.get(levelOf(draft));
    if (!level) throw new Error("no level");
    level.row.display_name = "Calc 3";
    expect(await freezeLevel(store, levelOf(draft), options)).toEqual({ ok: false, problems: [`Level "${levelOf(draft)}" is named "Calc 3", and a level name must be a number from 1 to 99, Calc 1 or Calc 2.`] });
  });

  it("asks a test row of an expression topic for the workbook skill it stands for, and a source sheet of its own topic", () => {
    const tag = "expr";
    const draft = withDisplayCodes(fullLevelDraft(tag), "3");
    const row = recs((recs(draft.sheets)[0].front as Rec).rows)[0];
    Object.assign(row, { shape: "alg.polynomial", limits: { first: { min: 2, max: 4 }, second: { min: 2, max: 4 }, operation: "any" } });
    const problemsWith = (rows: Rec[]) => { recs(draft.topics)[0].test = rows; return testReport(draft).problems; };
    const [facts] = TEST_ROWS[1];
    expect(problemsWith([facts])).toEqual(['Topic 3-1, test row "test-1-1": the topic teaches an expression skill (alg.polynomial), so the row names the skill it stands for in standsFor.']);
    expect(problemsWith([{ ...facts, standsFor: "alg.polynomial" }])).toEqual([]);
    expect(problemsWith([{ ...facts, standsFor: "fact.sub" }])).toEqual(['Topic 3-1, test row "test-1-1": it stands for "fact.sub", which no sheet of the topic teaches.']);
    const other = sheetIdOf(tag, 2, 2);
    expect(problemsWith([{ ...facts, standsFor: "alg.polynomial", fromSheet: other }])).toEqual([`Topic 3-1, test row "test-1-1": it is taken from the sheet "${other}", which is not a sheet of the topic.`]);
    expect(problemsWith([{ ...facts, standsFor: "alg.polynomial", fromSheet: sheetIdOf(tag, 1, 2) }])).toEqual([]);
  });

  it("computes display codes from positions: topic 11, sheet 3 is \"3-11\" on page 205", () => {
    expect(displayCode("3", 11)).toBe("3-11");
    expect(frontPage(10 * 10 + 2)).toBe(205);
    expect([frontPage(0), frontPage(199)]).toEqual([1, 399]);
    const coded = withDisplayCodes(fullLevelDraft("dc"), "7");
    expect(recs(coded.topics)[10].code).toBe("7-11");
    expect(recs(coded.sheets).find((s) => s.id === sheetIdOf("dc", 11, 3))?.firstPage).toBe(205);
  });
});

describe("reviews", () => {
  it("names a missing approval, a rejection, a request for changes and a stale approval in plain words", async () => {
    const store = memoryBankStore();
    const tag = freshTag();
    const draft = withSentinelNotes(fullLevelDraft(tag, { topics: 1 }));
    await importDraft(draft, store);
    const levelId = levelOf(draft);
    const rows = await store.readLevel(levelId);
    const [first, second, third] = rows.sheets.map((s) => s.sheet_id).sort();
    const review = (key: string, revision: number, decision: ReviewDecision) => reviewItem(store, { level_id: levelId, item_kind: "sheet", item_key: key, revision, reviewer: "Ana", decision, comment: null });
    expect(await review(first, 1, "approved")).toMatchObject({ ok: true });
    expect(await review(second, 1, "approved")).toMatchObject({ ok: true });
    expect(await review(second, 1, "rejected")).toMatchObject({ ok: true });
    expect(await review(third, 1, "approved")).toMatchObject({ ok: true });
    expect(await review(third, 1, "changes_requested")).toMatchObject({ ok: true });
    const problems = approvalProblems(rows, await store.readReviews(levelId));
    expect(problems).toContain(`Sheet "${second}" (revision 1) was rejected by Ana: fix it, then approve revision 1.`);
    expect(problems).toContain(`Sheet "${third}" (revision 1) needs changes, asked by Ana: fix it, then approve revision 1.`);
    expect(problems.some((p) => p.includes(`"${first}"`))).toBe(false);
    expect(problems.some((p) => /^(Question|Scenario|Region pack) /.test(p))).toBe(false);
  });

  it("refuses a review of an old revision, of an unknown or retired item, and with no reviewer", async () => {
    const store = memoryBankStore();
    const draft = fullLevelDraft(freshTag(), { topics: 1 });
    await importDraft(withExtraQuestions(draft, 1, "dropped"), store);
    await importDraft(draft, store);
    const levelId = levelOf(draft);
    expect(await reviewItem(store, { level_id: levelId, item_kind: "question", item_key: "dropped-1", revision: 2, reviewer: "Ana", decision: "approved", comment: null }))
      .toMatchObject({ ok: false, problem: expect.stringContaining("is not an item of level") });
    const base = { level_id: levelId, item_kind: "question" as const, item_key: String(recs(draft.questions)[0].id), revision: 1, reviewer: "Ana", decision: "approved" as const, comment: null };
    expect(await reviewItem(store, { ...base, revision: 2 })).toEqual({ ok: false, problem: `Question "${base.item_key}" is at revision 1, not revision 2: review the current revision.` });
    expect(await reviewItem(store, { ...base, item_key: "no-such-question" })).toMatchObject({ ok: false, problem: expect.stringContaining("is not an item of level") });
    expect(await reviewItem(store, { ...base, reviewer: "  " })).toMatchObject({ ok: false });
    expect(await store.readReviews(levelId)).toEqual([]);
  });
});

describe("snapshot items", () => {
  it("keeps the content of each item with its hash, and refuses a snapshot that holds a note", () => {
    const snapshot = { format: 1, id: "x-v1", level: { id: "x", name: "3" }, topics: [{ id: "t", code: "3-1", title: "T", sheets: ["s"] }], sheets: [{ id: "s", firstPage: 1 }] };
    const items = snapshotItems(snapshot);
    expect(items.map((i) => [i.kind, i.key, i.position])).toEqual([["level", "x", 0], ["topic", "t", 0], ["sheet", "s", 0]]);
    expect(manifestHash([...items].reverse())).toBe(manifestHash(items));
    expect(() => snapshotItems({ ...snapshot, sheets: [{ id: "s", firstPage: 1, basis: { note: SENTINEL } }] })).toThrow(/may not hold "basis"/);
    expect(() => snapshotItems({ ...snapshot, sheets: [{ id: "s", firstPage: 1, front: { rows: [{ id: "r", limits: { basis: "x" } }] } }] })).toThrow(/may not hold "basis"/);
    expect(snapshotItems({ ...snapshot, topics: [{ id: "t", code: "3-1", title: "basis", sheets: ["s"] }] })).toHaveLength(3);
  });

  it("refuses an item with a note in the memory store, as the database check does", async () => {
    const store = memoryBankStore();
    const draft = await importedLevel(store, freshTag(), { topics: 1 });
    const rows = await store.readLevel(levelOf(draft));
    const write = {
      levelId: levelOf(draft), expected: String(rows.version), version: 1, name: "x-v1", frozenBy: "Test admin", minEngineVersion: "x", contentHash: "0".repeat(64), manifestHash: "0".repeat(64),
      items: [...rows.sheets.map((s, i) => ({ kind: "sheet" as const, key: s.sheet_id, position: i, content: { basis: { note: SENTINEL } }, hash: "0".repeat(64) }))],
    };
    const more = freezeItems(await store.readLevel(levelOf(draft))).filter((item) => item.kind !== "sheet").map((item): [SnapshotItemKind, string] => [item.kind, item.key]);
    const items = [...write.items, ...more.map(([kind, key], i) => ({ kind, key, position: i, content: {}, hash: "0".repeat(64) }))];
    await expect(store.writeSnapshot({ ...write, items })).rejects.toThrow(/bank_snapshot_items_content_check/);
    expect(store.tables.snapshots.size).toBe(0);
  });
});

it("refuses an otherwise approved full story level if either launch pack or its school conventions are missing", async () => {
  const store = memoryBankStore();
  const tag = freshTag();
  const draft = fullLevelDraft(tag);
  const [canada] = recs(draft.regionPacks);
  Reflect.deleteProperty(canada, "clockFormat");
  Reflect.deleteProperty(canada.units as Rec, "mass");
  draft.regionPacks = [canada];
  draft.questions = recs(draft.questions).filter((q) => q.id !== "nickels-to-pennies");
  const result = await importDraft(draft, store);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  await approveAll(store, result.levelId);
  const renderer = fakeRenderer();

  expect(await freezeLevel(store, result.levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE })).toEqual({
    ok: false,
    problems: [
      'Region pack "CA": a full level needs units.mass.',
      'Region pack "CA": a full level needs clockFormat.',
      'A full level with word problems needs region pack "US".',
    ],
  });
  expect(await store.readSnapshots(result.levelId)).toEqual([]);
  expect(renderer.drawn.render).toEqual([]);
});
