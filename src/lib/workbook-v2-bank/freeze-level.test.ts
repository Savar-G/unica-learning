import { freezeContract, quickRenderer, type Rec, recs, freshTag, levelOf, importedLevel, writeOf, flaggedWriteOf, withTestRows } from "./freeze-contract.fixtures";
import { expect, it } from "vitest";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { freezeLevel } from "./freeze-level";
import { groupsFor, LINKS, QUICK_FREEZE, sheetIdOf, STORY_AT, TEST_ROWS } from "./freeze.fixtures";
import { hashOf } from "./snapshot-items";
import { readBookSnapshot } from "./snapshot-read";
import type { SnapshotItemKind, SnapshotItemRow, SnapshotWrite } from "./types";

function tampered(write: SnapshotWrite, kind: SnapshotItemKind, change: (item: SnapshotItemRow) => SnapshotItemRow): SnapshotWrite {
  let done = false;
  const items = write.items.map((item) => {
    if (done || item.kind !== kind) return item;
    done = true;
    const changed = change(structuredClone(item));
    return { ...changed, hash: hashOf(changed.content) };
  });
  return { ...write, items };
}

freezeContract((makeStore) => {
  it("refuses a level whose groups or builds-on links break a rule, with a sentence for each problem, and the write refuses it too", async () => {
    const { store } = makeStore();
    const draft = await importedLevel(store, freshTag());
    const levelId = levelOf(draft);
    const withLadder = async (groups: unknown, links: Record<number, unknown>) => {
      const rows = await store.readLevel(levelId);
      if (!rows.level) throw new Error("no level");
      const buildsOn = Object.fromEntries(Object.entries({ ...LINKS, ...links }).map(([t, one]) => [`topic-${t}`, one]));
      const ladder = { ...(groups === undefined ? {} : { groups }), buildsOn };
      const written = await store.writeLevel({ expected: rows.version, level: { ...rows.level, config: { ...rows.level.config, ladder } as typeof rows.level.config }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
      if (!written.ok) throw new Error(written.problem);
    };
    const keys = (...topics: number[]) => topics.map((keyTopic) => ({ keyTopic }));
    const cases: [string, unknown, Record<number, unknown>, string[], string | null][] = [
      ["no groups", undefined, {}, ["The level has no groups: give it 3 groups of 6 to 8 topics in a row, each ending at its key topic."], null],
      ["2 groups", keys(10, 20), {}, ["The level has 2 groups, and a level has exactly 3 groups of 6 to 8 topics in a row."], "it must have exactly 3 groups"],
      ["a group of 5 topics", keys(5, 13, 20), {}, ["Group 1 ends at topic 5 and holds 5 topics, and a group holds 6 to 8 topics in a row."], "each group must hold 6 to 8 topics in a row"],
      ["a group of 9 topics", keys(6, 15, 20), {}, ["Group 2 ends at topic 15 and holds 9 topics, and a group holds 6 to 8 topics in a row.", "Group 3 ends at topic 20 and holds 5 topics, and a group holds 6 to 8 topics in a row."], "each group must hold 6 to 8 topics in a row"],
      ["a group with no key topic", [{ keyTopic: 7 }, {}, { keyTopic: 20 }], {}, ['Group 2 has no key topic: give it the number of its last topic, such as { "keyTopic": 7 }.'], "each group must hold 6 to 8 topics in a row"],
      ["a last group that stops short", keys(6, 12, 18), {}, ["The last group ends at topic 18, and it must end at topic 20, the last topic of the level."], "the last group must end at the last topic"],
      ["a link to the topic itself", groupsFor(20), { 8: ["3-8"] }, ['Topic 3-8 builds on "3-8", which is the topic itself.'], "do not point to an earlier topic: 3-8 -> 3-8"],
      ["links up the ladder", groupsFor(20), { 8: ["3-9", "4-1"] }, [
        'Topic 3-8 builds on "3-9", which comes later in the ladder: a topic builds only on topics before it.',
        'Topic 3-8 builds on "4-1", which comes later in the ladder: a topic builds only on topics before it.',
      ], "do not point to an earlier topic: 3-8 -> 3-9, 3-8 -> 4-1"],
      ["3 links", groupsFor(20), { 8: ["3-1", "3-2", "2-5"] }, ["Topic 3-8 has 3 builds-on links, and a topic has at most 2."], "these topics have more than 2 builds-on links: 3-8"],
    ];
    for (const [name, groups, links, problems, refusal] of cases) {
      await withLadder(groups, links);
      const renderer = fakeRenderer();
      expect(await freezeLevel(store, levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE }), name).toEqual({ ok: false, problems });
      expect(renderer.drawn.render, name).toEqual([]);
      if (refusal) expect(await store.writeSnapshot(writeOf(await store.readLevel(levelId), 1)), name).toMatchObject({ ok: false, problem: expect.stringContaining(refusal) });
    }
    expect(await store.readSnapshots(levelId)).toEqual([]);
  });

  it("refuses a level that the placement test cannot use, with a sentence for each problem, and the write refuses it too", async () => {
    const { store } = makeStore();
    const tag = freshTag();
    const draft = await importedLevel(store, tag);
    const levelId = levelOf(draft);
    const storySheet = sheetIdOf(tag, STORY_AT.topic, STORY_AT.sheet);
    const typed = (entries: { by: string; answer: string[] }[]) => ({ id: "typed", prompt: "3/4 - 1/4 =", entries, form: "fraction" });
    const cases: [string, Record<number, readonly Rec[] | undefined>, (string | RegExp)[], string | null][] = [
      ["an answer entered by one person", { 5: [...TEST_ROWS[5], typed([{ by: "Ana", answer: ["1", "2"] }])] },
        ['Topic 3-5, test row "typed": its answer was entered by 1 person, and an answer with no shape is entered by two people with the same result.'],
        "these test rows have no answer that two people entered alike: 3-5/typed"],
      ["two answers that differ", { 5: [...TEST_ROWS[5], typed([{ by: "Ana", answer: ["2", "4"] }, { by: "Ben", answer: ["1", "2"] }])] },
        ['Topic 3-5, test row "typed": Ana entered "2, 4" and Ben entered "1, 2", so its answer is not checked.'],
        "these test rows have no answer that two people entered alike: 3-5/typed"],
      ["an entry with no answer", { 5: [...TEST_ROWS[5], { ...typed([{ by: "Ana", answer: ["1", "2"] }]), entries: [{ by: "Ana", answer: ["1", "2"] }, { by: "Ben" }] }] },
        ["Topic 3-5, test row \"typed\", entry 2: answer is missing."], "these test rows have no answer that two people entered alike: 3-5/typed"],
      ["two entries with no answer", { 5: [...TEST_ROWS[5], { ...typed([]), entries: [{ by: "Ana" }, { by: "Ben" }] }] },
        ["Topic 3-5, test row \"typed\", entry 1: answer is missing.", "Topic 3-5, test row \"typed\", entry 2: answer is missing."], "these test rows have no answer that two people entered alike: 3-5/typed"],
      ["an answer with no boxes", { 5: [...TEST_ROWS[5], typed([{ by: "Ana", answer: [] }, { by: "Ben", answer: [] }])] },
        ["Topic 3-5, test row \"typed\", entry 1: answer must be a list of the texts of its boxes.", "Topic 3-5, test row \"typed\", entry 2: answer must be a list of the texts of its boxes."], "these test rows have no answer that two people entered alike: 3-5/typed"],
      ["an entry that is not an object", { 5: [...TEST_ROWS[5], { ...typed([]), entries: [{ by: "Ana", answer: ["1", "2"] }, { by: "Ben", answer: ["1", "2"] }, null] }] },
        ["Topic 3-5, test row \"typed\", entry 3: this must be an object."], "these test rows have no answer that two people entered alike: 3-5/typed"],
      ["an entry that names no person", { 5: [...TEST_ROWS[5], typed([{ by: " ", answer: ["1", "2"] }, { by: "Ben", answer: ["1", "2"] }])] },
        ["Topic 3-5, test row \"typed\", entry 1: by must be text with no space at its ends."], "these test rows have no answer that two people entered alike: 3-5/typed"],
      ["an answer in another form", { 5: [{ ...TEST_ROWS[5][0], form: "fraction" }] },
        [/^Topic 3-5, test row "test-5-1": the question ".+" has the answer "\d+", which is not a fraction in two boxes\.$/], null],
      ["a row taken from a word sheet", { 2: [{ ...TEST_ROWS[2][0], fromSheet: storySheet }] },
        [`Topic 3-2, test row "test-2-1": it is taken from the word sheet "${storySheet}", and test rows are never taken from word sheets.`],
        "these test rows are word problems or come from word sheets: 3-2/test-2-1"],
      ["a key topic with too few questions", { 7: [{ ...TEST_ROWS[7][0], limits: { tables: [10], second: { min: 0, max: 10 }, result: { min: 0, max: 20 }, order: "mixed" } }] },
        ["Topic 3-7 is a key topic and has 11 distinct checked test questions, and a key topic needs at least 15.", "Topic 3-8 builds on 3-7, which is not tested: a topic builds only on tested topics."],
        "these key topics are not tested: 3-7"],
      ["17 tested topics", { 3: undefined, 9: undefined, 15: undefined },
        ["The level has 17 tested topics, and a level needs at least 18: give more topics 8 distinct checked test questions (15 for a key topic)."],
        "it has 17 tested topics, and a level needs at least 18"],
      ["2 untested topics in a group", { 3: undefined, 4: undefined },
        ["Group 1 has 2 untested topics (3-3, 3-4), and a group may have at most 1."], "these groups have more than 1 untested topic: 1"],
      ["a link to an untested topic", { 1: undefined },
        ["Topic 3-2 builds on 3-1, which is not tested: a topic builds only on tested topics."], "these builds-on links point to an untested topic: 3-2 -> 3-1"],
    ];
    for (const [name, change, problems, refusal] of cases) {
      await withTestRows(store, levelId, change);
      const renderer = fakeRenderer();
      const result = await freezeLevel(store, levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE });
      expect(result.ok ? [] : result.problems, name).toEqual(problems.map((one) => (typeof one === "string" ? one : expect.stringMatching(one))));
      expect(renderer.drawn.render, name).toEqual([]);
      if (refusal) expect(await store.writeSnapshot(flaggedWriteOf(await store.readLevel(levelId), 1)), name).toMatchObject({ ok: false, problem: expect.stringContaining(refusal) });
    }
    await withTestRows(store, levelId, {});
    const elsewhere = await freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE, testedElsewhere: new Map([["2-20", false]]) });
    expect(elsewhere).toMatchObject({ ok: false, problems: ["Topic 3-8 builds on 2-20, which is not tested: a topic builds only on tested topics."] });
    const rows = await store.readLevel(levelId);
    const flagged = flaggedWriteOf(rows, 1);
    expect(await store.writeSnapshot(tampered(flagged, "topic", (item) => ({ ...item, content: { ...item.content, tested: "yes" } }))))
      .toMatchObject({ ok: false, problem: expect.stringContaining("every topic must say whether it is tested") });
    await withTestRows(store, levelId, { 3: undefined });
    const third = flaggedWriteOf(await store.readLevel(levelId), 1);
    const claimed = third.items.map((item) => (item.key === "topic-3" ? { ...item, content: { ...item.content, tested: true }, hash: hashOf({ ...item.content, tested: true }) } : item));
    expect(await store.writeSnapshot({ ...third, items: claimed })).toMatchObject({ ok: false, problem: expect.stringContaining("these topics are tested and have no test rows: 3-3") });
    expect(await store.readSnapshots(levelId)).toEqual([]);
    expect(await store.writeSnapshot(third)).toMatchObject({ ok: true });
  }, 60_000);

  it("requires a default region while live story content remains in the working copy", async () => {
    const { store } = makeStore();
    const draft = await importedLevel(store, freshTag());
    const levelId = levelOf(draft);
    const rows = await store.readLevel(levelId);
    if (!rows.level) throw new Error("no level");
    expect(await store.writeLevel({ expected: rows.version, level: { ...rows.level, default_region: null },
      topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] })).toMatchObject({ ok: true });
    const problem = "set a default region or retire its questions, scenarios and region packs";
    const renderer = fakeRenderer();
    expect(await freezeLevel(store, levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE })).toMatchObject({
      ok: false, problems: [expect.stringContaining(problem)],
    });
    expect(renderer.drawn.render).toEqual([]);
    expect(await store.writeSnapshot(writeOf(await store.readLevel(levelId), 1))).toMatchObject({
      ok: false, problem: expect.stringContaining(problem),
    });
    expect(await store.readSnapshots(levelId)).toEqual([]);
  });

  it("never lets an approval or a snapshot cover content that was not reviewed", async () => {
    const { store, tables } = makeStore();
    const tag = freshTag();
    const draft = await importedLevel(store, tag, { topics: 2 });
    const levelId = levelOf(draft);
    let rows = await store.readLevel(levelId);
    if (!rows.level) throw new Error("no level");
    const [sheet] = [...rows.sheets].sort((a, b) => a.position - b.position);
    const changed = structuredClone(sheet.content) as Rec;
    (changed.front as Rec).instruction = "Changed after the approval.";
    const edit = (sheets: typeof rows.sheets) => store.writeLevel({ expected: rows.version, level: rows.level!, topics: [], questions: [], scenarios: [], regionPacks: [], sheets });

    expect(await edit([{ ...sheet, content: changed as typeof sheet.content }])).toMatchObject({ ok: false, problem: expect.stringContaining("an edit needs a new revision") });
    expect(await edit([{ ...sheet, revision: 0 }])).toMatchObject({ ok: false, problem: expect.stringContaining("would go back from revision 1 to 0") });
    const future = { level_id: levelId, item_kind: "sheet" as const, item_key: sheet.sheet_id, revision: 2, reviewer: "Test reviewer", decision: "approved" as const, comment: null };
    expect(await store.addReview(future)).toMatchObject({ ok: false, problem: expect.stringContaining("is not a live item at revision 2") });
    expect((await store.readReviews(levelId)).some((r) => r.revision === 2)).toBe(false);

    rows = await store.readLevel(levelId);
    const write = writeOf(rows, 1);
    const other = write.items.filter((item) => item.kind === "sheet")[1];
    const swapped: [SnapshotItemKind, (item: SnapshotItemRow) => SnapshotItemRow][] = [
      ["sheet", (item) => ({ ...item, content: { ...other.content, id: item.key } })],
      ["question", (item) => ({ ...item, content: { ...item.content, difficulty: 9 } })],
      ["scenario", (item) => ({ ...item, content: { ...item.content, place: "a changed place" } })],
      ["region_pack", (item) => ({ ...item, content: { ...item.content, spelling: {} } })],
      ["topic", (item) => ({ ...item, content: { ...item.content, title: "A changed title" } })],
      ["level", (item) => ({ ...item, content: { ...item.content, level: { id: levelId, name: "4" } } })],
      ["sheet", (item) => ({ ...item, position: item.position + 1 })],
    ];
    for (const [kind, change] of swapped) {
      expect(await store.writeSnapshot(tampered(write, kind, change))).toMatchObject({ ok: false, problem: expect.stringContaining("is not the approved working copy") });
    }
    const falseItem = { ...write, items: write.items.map((item, i) => (i === 1 ? { ...item, hash: "b".repeat(64) } : item)) };
    expect(await store.writeSnapshot(falseItem)).toMatchObject({ ok: false, problem: expect.stringContaining(`the hash of these snapshot items is not the hash of their content: ${write.items[1].kind} "${write.items[1].key}"`) });
    expect(await store.writeSnapshot({ ...write, manifestHash: "c".repeat(64) })).toMatchObject({ ok: false, problem: expect.stringContaining("the manifest hash is not the hash of the snapshot items") });
    expect(await store.writeSnapshot({ ...write, contentHash: "a".repeat(64) })).toMatchObject({ ok: false, problem: expect.stringContaining("the content hash is not the hash of the snapshot") });
    expect(await store.readSnapshots(levelId)).toEqual([]);
    const first = await store.writeSnapshot(write);
    if (!first.ok) throw new Error(first.problem);

    const both = await Promise.all([store.writeSnapshot(writeOf(rows, 2)), store.writeSnapshot(writeOf(rows, 2, `${levelId}-v2b`))]);
    expect(both.filter((one) => one.ok)).toHaveLength(1);
    expect(both.find((one) => !one.ok)).toMatchObject({ problem: expect.stringContaining("version 2 is taken") });
    expect((await store.readSnapshots(levelId)).map((s) => s.version)).toEqual([1, 2]);

    const sheetIds = [sheet.sheet_id];
    const part = await readBookSnapshot(store, first.snapshotId, sheetIds);
    if (!part.ok) throw new Error(part.problem);
    expect(part.whole).toEqual({ id: write.name, hash: write.contentHash, partHash: hashOf(part.snapshot) });

    const book = { bookId: `book-${tag}`, childId: "invented-child", sheets: [{ sheetId: sheet.sheet_id, attempt: 1, startsDay: true, qr: { front: "invented-front", back: "invented-back" } }] };
    expect(planBook({ snapshot: part.snapshot, book, whole: part.whole })).toMatchObject({ ok: true, snapshot: { id: write.name, hash: write.contentHash } });
    const changedPart = structuredClone(part.snapshot);
    (recs(changedPart.sheets)[0].front as Rec).instruction = "Changed after the read.";
    expect(planBook({ snapshot: changedPart, book, whole: part.whole })).toEqual({ ok: false, problems: [`The part of snapshot "${write.name}" is not the part that was read and checked against it.`] });

    const frozenRows = tables.snapshotItems.get(first.snapshotId) ?? [];
    const question = frozenRows.find((item) => item.kind === "question")!;
    const changedQuestion = { ...question, content: { ...question.content, difficulty: 9 }, hash: hashOf({ ...question.content, difficulty: 9 }) };
    tables.snapshotItems.set(first.snapshotId, frozenRows.map((item) => (item === question ? changedQuestion : item)));
    expect(await readBookSnapshot(store, first.snapshotId, sheetIds)).toMatchObject({ ok: false, problem: expect.stringContaining("do not match its manifest") });
    const pack = frozenRows.find((item) => item.kind === "region_pack");
    if (!pack) throw new Error("no region pack");
    const extraPack = { ...pack, key: "XX", position: 9, content: { ...pack.content, id: "XX" }, hash: hashOf({ ...pack.content, id: "XX" }) };
    tables.snapshotItems.set(first.snapshotId, [...frozenRows, extraPack]);
    expect(await readBookSnapshot(store, first.snapshotId, sheetIds)).toMatchObject({ ok: false, problem: expect.stringContaining("do not match its manifest") });
    const extraSheet = { ...frozenRows.find((item) => item.kind === "sheet")!, key: "added-later", position: 99 };
    extraSheet.content = { ...extraSheet.content, id: "added-later" };
    extraSheet.hash = hashOf(extraSheet.content);
    tables.snapshotItems.set(first.snapshotId, [...frozenRows, extraSheet]);
    expect(await readBookSnapshot(store, first.snapshotId, ["added-later"])).toMatchObject({ ok: false, problem: expect.stringContaining("do not match its manifest") });
    tables.snapshotItems.set(first.snapshotId, frozenRows);
    expect(await readBookSnapshot(store, first.snapshotId, ["no-such-sheet"])).toMatchObject({ ok: false, problem: expect.stringContaining('has no sheet "no-such-sheet"') });

    const levelNow = await store.readLevel(levelId);
    tables.sheets.delete(sheet.sheet_id);
    const back = await store.writeLevel({ expected: levelNow.version, level: levelNow.level!, topics: [], questions: [], scenarios: [], regionPacks: [], sheets: [{ ...sheet, content: changed as typeof sheet.content }] });
    expect(back).toMatchObject({ ok: false, problem: expect.stringContaining("comes back at revision 1") });
  }, 60_000);
});
