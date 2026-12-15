// The test-only freeze (UNI-330): a level frozen for the placement test before its workbook sheets exist (case A: a
// draft with no sheet) or while they are drafts nobody approved (case B: a full level), with scope "test". One contract
// runs on the memory store and on the Supabase store over a fake PostgREST. bank_freeze_level and bank_write_level keep
// the same rules in SQL (migration 20261207200000_bank_test_only_freeze, probed by supabase/tests/bank_test_only_freeze.mjs).
import { describe, expect, it } from "vitest";
import { markAnswerV2 } from "@/lib/assessment-v2-attempt/marking";
import { publicQuestion } from "@/lib/assessment-v2-attempt/replay";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { contentOf } from "@/lib/workbook-v2/build/freeze-bank";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { checkDraft } from "./draft";
import { freezeLevel, freezeTestLevel, snapshotName } from "./freeze-level";
import { approveAll, fullLevelDraft, QUICK_FREEZE, testOnlyDraft, withOwnPrompts } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { readLadder, readLadderAtVersions } from "./ladder-reader";
import { memoryBankStore } from "./memory-store";
import { frozenTestItems, frozenTestSnapshot, hashOf, manifestHash, snapshotItems } from "./snapshot-items";
import { fakeBankSupabase, named } from "./store.fixtures";
import { withoutTested } from "./test-topics";
import { supabaseBankStore } from "./supabase-store";
import type { BankStore, SnapshotItemRow, SnapshotWrite } from "./types";

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];
const levelOf = (draft: Rec) => String((draft.level as Rec).id);

/** A test-only draft whose odd topics keep their shape test rows and whose even topics have entered rows of their own. */
function mixedDraft(tag: string, name = "3"): Rec {
  const shaped = named(testOnlyDraft(tag), name);
  const entered = withOwnPrompts(shaped, `M${name}`);
  recs(entered.topics).forEach((topic, i) => {
    if (i % 2 === 0) topic.test = structuredClone(recs(shaped.topics)[i].test);
  });
  return entered;
}

function placementStoryDraft(): Rec {
  const draft = mixedDraft("placement-story", "8");
  recs(draft.topics)[10].test = Array.from({ length: 8 }, (_, index) => {
    const x = index + 2;
    const y = x + 3;
    return {
      id: `synthetic-story-${index + 1}`,
      prompt: `A test shelf has x blocks and a second shelf has y. There are ${x + y} blocks in all. The second shelf has 3 more. What are x and y?`,
      form: "solution_pair",
      presentation: "story",
      entries: [
        { by: "Fixture checker one", answer: [String(x), String(y)] },
        { by: "Fixture checker two", answer: [String(x), String(y)] },
      ],
    };
  });
  return draft;
}

async function imported(store: BankStore, draft: Rec): Promise<string> {
  const result = await importDraft(draft, store);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  return levelOf(draft);
}

async function testFrozen(store: BankStore, draft: Rec) {
  const levelId = await imported(store, draft);
  const frozen = await freezeTestLevel(store, levelId, { frozenBy: "Test admin" });
  if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
  return { levelId, frozen };
}

/** Sets the status of a level through the store's write, as the admin tool would. */
async function setStatus(store: BankStore, levelId: string, status: "draft" | "live" | "retired") {
  const rows = await store.readLevel(levelId);
  if (!rows.level) throw new Error(`no level ${levelId}`);
  return store.writeLevel({ expected: rows.version, level: { ...rows.level, status }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
}

const STORES: [string, () => BankStore][] = [
  ["memory", () => memoryBankStore()],
  ["Supabase (fake PostgREST)", () => supabaseBankStore(fakeBankSupabase().db)],
];

describe.each(STORES)("a test-only freeze on the %s store", (_name, makeStore) => {
  it("freezes standalone stories and serves their prose and ordered pair controls from the pin", async () => {
    const store = makeStore();
    const draft = placementStoryDraft();
    const { levelId } = await testFrozen(store, draft);
    expect(await store.exportLevelDraft(levelId)).toEqual(draft);

    const latest = await readLadder(store);
    if (!latest.ok) throw new Error(latest.problems.join("\n"));
    const pinned = await readLadderAtVersions(store, latest.versions);
    if (!pinned.ok) throw new Error(pinned.problems.join("\n"));
    const topic = pinned.ladder[0].groups.flatMap((group) => group.topics).find(({ id }) => id === "8-11")!;
    expect(topic.tested).toBe(true);
    expect(topic.questions).toHaveLength(8);
    const question = topic.questions.find(({ id }) => id.endsWith("synthetic-story-1-1"))!;
    expect(publicQuestion({ levelId, topicId: topic.id, question }, pinned)).toEqual({
      levelId, topicId: "8-11", question, form: "solution_pair", presentation: "story", boxesCount: 2, lowestTerms: false,
    });
    const key = pinned.answers[question.id];
    expect(markAnswerV2(["2.0", "10/2"], key)).toMatchObject({ ok: true, right: true });
    expect(markAnswerV2(["5", "2"], key)).toMatchObject({ ok: true, right: false });
    expect(markAnswerV2(["2"], key).ok).toBe(false);
  });

  it("case A: imports a draft with no sheet, reads it back field for field, freezes it for the test and reads the ladder", async () => {
    const store = makeStore();
    const draft = mixedDraft("tqa");
    expect(checkDraft(draft).ok).toBe(true);
    const levelId = await imported(store, draft);
    expect(await store.exportLevelDraft(levelId)).toEqual(draft);

    const frozen = await freezeTestLevel(store, levelId, { frozenBy: "Test admin", expectedVersion: 1 });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(frozen).toMatchObject({ version: 1, name: snapshotName(levelId, 1), capacity: [], warnings: [] });
    expect(frozen.test.filter((topic) => topic.tested)).toHaveLength(20);
    expect(frozen.snapshot.sheets).toEqual([]);
    expect(recs(frozen.snapshot.topics).every((topic) => Array.isArray(topic.sheets) && topic.sheets.length === 0 && typeof topic.tested === "boolean")).toBe(true);
    expect(validateSnapshot(frozen.snapshot).ok).toBe(false);
    expect(validateSnapshot(frozen.snapshot, undefined, undefined, { allowEmptySheets: true })).toMatchObject({ ok: true, hash: frozen.hash });

    const [meta] = await store.readSnapshots(levelId);
    expect(meta).toMatchObject({ version: 1, scope: "test", item_count: 21, content_hash: frozen.hash, manifest_hash: frozen.manifestHash });
    const items = await store.readSnapshotItems(meta.id);
    expect(new Set(items.map((item) => item.kind))).toEqual(new Set(["level", "topic"]));

    const ladder = await readLadder(store);
    if (!ladder.ok) throw new Error(ladder.problems.join("\n"));
    expect(ladder.ladder).toHaveLength(1);
    expect(ladder.ladder[0].groups.map((group) => group.topics.length)).toEqual([7, 6, 7]);
    expect(ladder.ladder[0].groups.flatMap((group) => group.topics).every((topic) => topic.tested && topic.questions.length >= 8)).toBe(true);
    expect(ladder.versions).toEqual([expect.objectContaining({ levelId, snapshotId: meta.id, version: 1, contentHash: frozen.hash })]);
    const again = await readLadderAtVersions(store, ladder.versions);
    expect(again).toEqual(ladder);
  });

  it("case B: freezes a full level of unapproved draft sheets for the test only, and leaves its working copy as it was", async () => {
    const store = makeStore();
    const levelId = await imported(store, fullLevelDraft("tqb"));
    const before = await store.readLevel(levelId);
    const frozen = await freezeTestLevel(store, levelId, { frozenBy: "Test admin" });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    const [meta] = await store.readSnapshots(levelId);
    expect(meta.scope).toBe("test");
    const items = await store.readSnapshotItems(meta.id);
    expect(items.filter((item) => item.kind !== "level" && item.kind !== "topic")).toEqual([]);
    expect(items.find((item) => item.kind === "level")?.content).not.toHaveProperty("defaultRegion");
    expect({ ...frozen.snapshot, topics: recs(frozen.snapshot.topics).map(withoutTested) }).toEqual(frozenTestSnapshot(before, frozen.name));
    // The working copy: the same 200 draft sheets and word problems, with no review.
    expect(await store.readLevel(levelId)).toEqual(before);
    expect(before.sheets).toHaveLength(200);
    expect(before.sheets.every((sheet) => sheet.status === "draft")).toBe(true);
    expect(await store.readReviews(levelId)).toEqual([]);
    // A level cannot go live on a test-only snapshot.
    expect(await setStatus(store, levelId, "live")).toEqual({ ok: false, problem: `bank level ${levelId}: it cannot go live until it has a full workbook freeze` });
    expect((await readLadder(store)).ok).toBe(true);
  });

  it("refuses a new level that starts live, and a test-only freeze of a level that has no groups", async () => {
    const store = makeStore();
    const draft = testOnlyDraft("tqc");
    const rows = checkDraft(draft);
    if (!rows.ok) throw new Error(rows.problems.join("\n"));
    expect(await store.writeLevel({ expected: null, level: { ...rows.rows.level, status: "live" }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] }))
      .toEqual({ ok: false, problem: `bank level ${levelOf(draft)}: it cannot go live until it has a full workbook freeze` });
    const noGroups = structuredClone(draft);
    delete (noGroups.level as Rec).groups;
    const levelId = await imported(store, noGroups);
    const refused = await freezeTestLevel(store, levelId, { frozenBy: "Test admin" });
    expect(refused).toMatchObject({ ok: false, problems: ["The level has no groups: give it 3 groups of 6 to 8 topics in a row, each ending at its key topic."] });
    expect(await store.readSnapshots(levelId)).toEqual([]);
  });
});

describe("a draft and a snapshot with no sheet", () => {
  it.each([{ form: "number" }, { fromSheet: "synthetic-word-sheet" }, { presentation: "verse" }])(
    "rejects story metadata outside a standalone entered solution pair (%j)",
    (fields) => {
      const draft = placementStoryDraft();
      Object.assign(recs(recs(draft.topics)[10].test)[0], fields);
      expect(checkDraft(draft)).toMatchObject({
        ok: false,
        problems: expect.arrayContaining([expect.stringContaining('story presentation requires a standalone entered "solution_pair"')]),
      });
    },
  );

  it("reads empty sheet lists only when asked, and still refuses a topic that names a missing sheet", () => {
    const draft = contentOf(testOnlyDraft("tqv"));
    expect(validateSnapshot(draft)).toMatchObject({ ok: false, problems: expect.arrayContaining(["The snapshot: sheets must have at least 1 entry."]) });
    expect(validateSnapshot(draft, undefined, undefined, { allowEmptySheets: true }).ok).toBe(true);
    const missing = structuredClone(draft);
    recs(missing.topics)[0].sheets = ["no-such-sheet"];
    expect(validateSnapshot(missing, undefined, undefined, { allowEmptySheets: true })).toMatchObject({ ok: false, problems: ['Topic "topic-1": there is no sheet "no-such-sheet".'] });
  });

  it("checks a draft with any sheet as a whole workbook level: every topic needs a sheet", () => {
    const draft = fullLevelDraft("tqd");
    const sheetless = recs(draft.topics)[0].sheets as string[];
    recs(draft.topics)[0].sheets = [];
    draft.sheets = recs(draft.sheets).filter((sheet) => !sheetless.includes(String(sheet.id)));
    expect(checkDraft(draft)).toMatchObject({ ok: false, problems: expect.arrayContaining(['Topic "topic-1": sheets must have at least 1 entry.']) });
  });
});

describe("a test-only freeze, then the full freeze", () => {
  it("writes version 2 with scope full once the 200 sheets are approved, and only then can the level go live", async () => {
    const store = memoryBankStore();
    const levelId = await imported(store, fullLevelDraft("tqf"));
    const test = await freezeTestLevel(store, levelId, { frozenBy: "Test admin" });
    expect(test).toMatchObject({ ok: true, version: 1 });
    expect(await freezeLevel(store, levelId, { renderer: fakeRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE })).toMatchObject({ ok: false });
    await approveAll(store, levelId);
    const full = await freezeLevel(store, levelId, { renderer: fakeRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE, expectedVersion: 2 });
    if (!full.ok) throw new Error(full.problems.join("\n"));
    expect((await store.readSnapshots(levelId)).map((s) => [s.version, s.scope])).toEqual([[1, "test"], [2, "full"]]);
    expect(await setStatus(store, levelId, "live")).toMatchObject({ ok: true });
    // A live level's books come from its full snapshot: it takes no test-only snapshot.
    const refused = await freezeTestLevel(store, levelId, { frozenBy: "Test admin" });
    expect(refused).toMatchObject({ ok: false, problems: [expect.stringContaining("cannot take a test-only freeze")] });
    // Back to draft and live again: its latest snapshot is still the full one.
    expect(await setStatus(store, levelId, "draft")).toMatchObject({ ok: true });
    expect(await setStatus(store, levelId, "live")).toMatchObject({ ok: true });
  }, 240_000);
});

describe("the checks of a test-only freeze", () => {
  it("refuses a key topic with too few questions, fewer than 18 tested topics, and a builds-on link to an untested topic", async () => {
    const store = memoryBankStore();
    const draft = testOnlyDraft("tqk");
    const few = { id: "few", shape: "fact.add", limits: { tables: [1], second: { min: 0, max: 3 }, result: { min: 0, max: 20 }, order: "mixed" }, form: "number" };
    recs(draft.topics)[6].test = [few];
    for (const t of [3, 4, 5]) delete recs(draft.topics)[t - 1].test;
    const levelId = await imported(store, draft);
    const refused = await freezeTestLevel(store, levelId, { frozenBy: "Test admin" });
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.problems).toEqual(expect.arrayContaining([
      expect.stringContaining("Topic 3-7 is a key topic and has"),
      expect.stringContaining("The level has 16 tested topics"),
      expect.stringContaining("Group 1 has 4 untested topics"),
      expect.stringContaining("Topic 3-8 builds on 3-7, which is not tested"),
    ]));
    expect(await store.readSnapshots(levelId)).toEqual([]);
  });

  it("refuses a test row taken from a sheet when the topic has no sheet, and lets a row name the skill it stands for", async () => {
    const store = memoryBankStore();
    const draft = testOnlyDraft("tqs");
    const row = recs(recs(draft.topics)[0].test)[0];
    const fromSheet = structuredClone(draft);
    recs(recs(fromSheet.topics)[0].test)[0].fromSheet = "tqs-t1-s1";
    const id = await imported(store, fromSheet);
    const refused = await freezeTestLevel(store, id, { frozenBy: "Test admin" });
    expect(refused).toMatchObject({ ok: false });
    expect(refused.ok ? [] : refused.problems).toContain(`Topic 3-1, test row "${String(row.id)}": it is taken from the sheet "tqs-t1-s1", which is not a sheet of the topic.`);
    const standsFor = testOnlyDraft("tqs2");
    recs(recs(standsFor.topics)[0].test)[0].standsFor = "fact.add";
    const id2 = await imported(store, standsFor);
    expect(await freezeTestLevel(store, id2, { frozenBy: "Test admin" })).toMatchObject({ ok: true });
  });

  it("checks the frozen levels both ways: no link up the ladder, no shared question, no link to an untested topic", async () => {
    const store = memoryBankStore();
    const four = withOwnPrompts(named(testOnlyDraft("tq4"), "4"), "L4");
    recs(four.topics)[0].buildsOn = ["3-19"];
    await testFrozen(store, four);
    // Level 3 with the questions of Level 4: such a question counts for no topic of Level 3.
    const same = named(testOnlyDraft("tq3same"), "3");
    recs(same.topics).forEach((topic, i) => { topic.test = structuredClone(recs(four.topics)[i].test); });
    const shared = await freezeTestLevel(store, await imported(store, same), { frozenBy: "Test admin" });
    expect(shared.ok ? [] : shared.problems).toContain("Topics 3-1, 3-2, 3-3, 3-4, 3-5, 3-6, 3-7, 3-8, 3-9, 3-10, 3-11, 3-12, 3-13, 3-14, 3-15, 3-16, 3-17, 3-18, 3-19, 3-20 give test questions that another frozen level already gives, and such a question counts for no topic.");
    // Level 3 of its own questions with 3-19 untested: Level 4 builds on it.
    const three = withOwnPrompts(testOnlyDraft("tq3"), "L3");
    recs(three.topics)[18].test = recs(recs(three.topics)[18].test).slice(0, 1);
    const untested = await freezeTestLevel(store, await imported(store, three), { frozenBy: "Test admin" });
    expect(untested).toMatchObject({ ok: false, problems: ["Topic 4-1 of the frozen Level 4 builds on 3-19, which this level would leave untested: a topic builds only on tested topics."] });
    // Level 5 linking up to Level 6, frozen above it, is refused.
    await testFrozen(store, withOwnPrompts(named(testOnlyDraft("tq6"), "6"), "L6"));
    const five = withOwnPrompts(named(testOnlyDraft("tq5"), "5"), "L5");
    recs(five.topics)[1].buildsOn = ["6-1"];
    const upward = await freezeTestLevel(store, await imported(store, five), { frozenBy: "Test admin" });
    expect(upward).toMatchObject({ ok: false, problems: [expect.stringContaining("Topic 5-2 builds on 6-1, and the frozen Level 6 is not below this level on the ladder")] });
  });

  it.each(STORES)("refuses a freeze whose topic codes the latest snapshot of another frozen level uses, so the ladder keeps reading (%s store)", async (_name, makeStore) => {
    const store = makeStore();
    const { levelId: first } = await testFrozen(store, withOwnPrompts(named(testOnlyDraft("tc3"), "3"), "L3"));
    // Renamed and moved up, the first level keeps the codes 3-1 to 3-20 in its latest snapshot.
    const rows = await store.readLevel(first);
    expect(await store.writeLevel({ expected: rows.version, level: { ...rows.level!, display_name: "4", position: 4 }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] }))
      .toMatchObject({ ok: true });
    const twin = await imported(store, withOwnPrompts(named(testOnlyDraft("tc3b"), "3"), "M3"));
    const codes = Array.from({ length: 20 }, (_, i) => `3-${i + 1}`).sort().join(", ");
    const problem = `bank level ${twin}: these topic codes are already used by another frozen level, Level 4 (${first}): ${codes}. Two topics of the ladder cannot share a code: rename this level, or retire the other one.`;
    expect(await freezeTestLevel(store, twin, { frozenBy: "Test admin" })).toMatchObject({ ok: false, problems: [problem] });
    // The store refuses the write itself, whichever caller sends it.
    expect(await store.writeSnapshot((await testWriteOf(store, twin)).write)).toEqual({ ok: false, problem:
      `bank level ${twin}: these topic codes are already used by another frozen level (${first}): ${codes}` });
    expect(await store.readSnapshots(twin)).toEqual([]);
    expect(await readLadder(store)).toMatchObject({ ok: true });
    // Once the first level is retired, its codes are free.
    expect(await setStatus(store, first, "retired")).toMatchObject({ ok: true });
    expect(await freezeTestLevel(store, twin, { frozenBy: "Test admin" })).toMatchObject({ ok: true, version: 1 });
    expect(await readLadder(store)).toMatchObject({ ok: true });
  });
});

/** The test-only write of frozenTestItems for the level as stored now, every topic tested, as version 1. */
async function testWriteOf(store: BankStore, levelId: string) {
  const rows = await store.readLevel(levelId);
  const name = snapshotName(levelId, 1);
  const items = (frozenTestItems(rows, name) ?? []).map((item): SnapshotItemRow => {
    if (item.kind !== "topic") return item;
    const content = { ...item.content, tested: true };
    return { ...item, content, hash: hashOf(content) };
  });
  const header = items.find((item) => item.kind === "level") as SnapshotItemRow;
  const snapshot = { ...header.content, topics: items.filter((item) => item.kind === "topic").map((item) => item.content), sheets: [] };
  const write: SnapshotWrite = {
    levelId, expected: rows.version as string, version: 1, name, scope: "test", frozenBy: "Test admin", minEngineVersion: "test",
    contentHash: hashOf(snapshot), manifestHash: manifestHash(items), items,
  };
  return { rows, write };
}

describe("the store's rules of a test-only snapshot write", () => {
  async function prepared(draft: Rec = fullLevelDraft("tqw")) {
    const store = memoryBankStore();
    const levelId = await imported(store, draft);
    return { store, levelId, ...(await testWriteOf(store, levelId)) };
  }

  it("writes exactly the header and topics of frozenTestItems, with no approval", async () => {
    const { store, write } = await prepared();
    expect(snapshotItems({ ...write.items[0].content, topics: [], sheets: [] })).toHaveLength(1);
    expect(await store.writeSnapshot(write)).toMatchObject({ ok: true, version: 1 });
  });

  it("refuses a sheet item, a topic without its tested flag, another scope and a live level", async () => {
    const { store, levelId, rows, write } = await prepared();
    const sheet = rows.sheets[0];
    const content = { id: sheet.sheet_id };
    expect(await store.writeSnapshot({ ...write, items: [...write.items, { kind: "sheet", key: sheet.sheet_id, position: 0, content, hash: hashOf(content) }] }))
      .toEqual({ ok: false, problem: `bank level ${levelId}: a test-only snapshot holds only the level header and its topics: sheet/${sheet.sheet_id}` });
    const unflagged = write.items.map((item, i) => (i === 1 ? { ...item, content: Object.fromEntries(Object.entries(item.content).filter(([key]) => key !== "tested")) } : item));
    expect(await store.writeSnapshot({ ...write, items: unflagged })).toEqual({ ok: false, problem: `bank level ${levelId}: every topic must say whether it is tested` });
    await expect(store.writeSnapshot({ ...write, scope: "partial" as never })).rejects.toThrow('the scope of a snapshot is "full" or "test"');
    // A write that names no scope is a full one: it needs every item, approved.
    expect(await store.writeSnapshot({ ...write, scope: undefined })).toMatchObject({ ok: false, problem: expect.stringContaining("not approved at their current revision") });
    expect(await store.readSnapshots(levelId)).toEqual([]);
  });

  it("refuses a full write of a level with no sheet, so the level can never go live on a snapshot with no book in it", async () => {
    const { store, levelId, write } = await prepared(testOnlyDraft("tqf"));
    // Nothing to approve and nothing to match: only the missing sheets refuse it.
    expect(await store.writeSnapshot({ ...write, scope: undefined })).toEqual({ ok: false, problem:
      `bank level ${levelId}: a full freeze requires workbook sheets; use scope "test" for a test-only snapshot` });
    expect(await store.writeSnapshot({ ...write, scope: "full" })).toMatchObject({ ok: false, problem: expect.stringContaining("a full freeze requires workbook sheets") });
    expect(await store.readSnapshots(levelId)).toEqual([]);
    expect(await store.writeSnapshot(write)).toMatchObject({ ok: true, version: 1 });
    expect(await setStatus(store, levelId, "live")).toEqual({ ok: false, problem: `bank level ${levelId}: it cannot go live until it has a full workbook freeze` });
  });
});
