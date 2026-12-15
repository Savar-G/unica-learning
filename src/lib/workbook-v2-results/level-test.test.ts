// The result of a level test applied to the child (UNI-255, D-392), with invented marks: a pass moves the child's bank state
// to the first sheet of the next level, a fail records the practice of its missed topics, an unknown changes nothing. The
// bank state runs on the memory store and on the Supabase store over a fake PostgREST. Invented levels, invented family.
import { describe, expect, it } from "vitest";
import { validateSnapshot, type Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { planNextBook } from "@/lib/workbook-v2/assemble/plan-book";
import type { LevelTestItem } from "@/lib/workbook-v2/assemble/level-test-result";
import type { TestBookletGroup } from "@/lib/workbook-v2/assemble/test-booklet-snapshot";
import type { ItemMark } from "@/lib/workbook-v2/results/sheet-results";
import { lateStartSnapshot, LATE_START_SHEETS_PER_TOPIC, LATE_START_TOPICS } from "@/lib/workbook-v2/testing/late-start";
import { fakeBookSupabase, memorySeeder, type BookSeeder, type SeedFamily } from "./book-store.fixtures";
import { memoryLevelTestStore, recordLevelTest, type RecordLevelTestInput } from "./level-test";
import { memoryBookStore } from "./memory-store";
import { childPosition } from "./progress";
import { supabaseBookStore } from "./supabase-store";
import type { BookStore, ChildBankState } from "./types";

const snapshotOf = (raw: unknown): Snapshot => {
  const read = validateSnapshot(raw);
  if (!read.ok) throw new Error(read.problems.join("\n"));
  return read.snapshot;
};
const LEVEL = snapshotOf(lateStartSnapshot());
/** The next invented level: the same shape under its own level id and its own sheet ids. */
const NEXT_RAW = JSON.parse(JSON.stringify(lateStartSnapshot()).replaceAll('"topic-', '"next-topic-').replace('"id":"level-2"', '"id":"level-3"').replace('"name":"2"', '"name":"3"').replaceAll('"code":"2-', '"code":"3-'));
const NEXT = snapshotOf(NEXT_RAW);
const REV = "abcdefabcdefabcdefabcdefabcd";
const LEVEL_7_ON = { pagesPerDay: 7, minutesPerPage: 3, masteryPercent: 80 };
const LEVELS_1_TO_6 = { pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90 };
const T20 = Array.from({ length: LATE_START_SHEETS_PER_TOPIC }, (_, s) => `topic-20-sheet-${s + 1}`);

const groups: TestBookletGroup[] = Array.from({ length: LATE_START_TOPICS }, (_, i) => ({
  topic: { id: `topic-${i + 1}`, code: `2-${i + 1}`, title: `Invented topic ${i + 1}` },
  sheetId: `test-${Math.floor(i / 2) + 1}`, sides: [i % 2 === 0 ? "front" : "back"], pages: [i + 1], items: 5,
}));
const items: LevelTestItem[] = groups.flatMap((g) => Array.from({ length: 5 }, (_, q) => ({ id: `${g.sheetId}/1/${g.sides[0]}/${q + 1}`, sheetId: g.sheetId, side: g.sides[0] })));
/** Every question right but `wrong` of each named topic, and the last `unmarked` questions with no mark. */
const marks = (wrong: Record<number, number>, unmarked = 0): ItemMark[] => items.slice(0, items.length - unmarked).map((item) => {
  const t = groups.findIndex((g) => g.sheetId === item.sheetId && g.sides[0] === item.side) + 1;
  const q = Number(item.id.split("/").pop());
  return { itemId: item.id, firstTry: q <= (wrong[t] ?? 0) ? "wrong" : "right" };
});
/** 13 wrong over 13 topics: 87%, and no topic missed. */
const thirteenWrong = Object.fromEntries(Array.from({ length: 13 }, (_, t) => [t + 1, 1]));

const adapters: [string, () => { store: BookStore; seeder: BookSeeder }][] = [
  ["memory", () => { const store = memoryBookStore(); return { store, seeder: memorySeeder(store) }; }],
  ["Supabase (fake PostgREST)", () => { const fake = fakeBookSupabase(); return { store: supabaseBookStore(fake.db), seeder: fake.seeder }; }],
];

/** A child who started at topic 20 of the level, mastered its 10 sheets in book 1 and has the level test in hand. */
async function child(make: () => { store: BookStore; seeder: BookSeeder }) {
  const { store, seeder } = make();
  const family: SeedFamily = {
    parentId: crypto.randomUUID(), childId: crypto.randomUUID(),
    books: [{ workbookId: crypto.randomUUID(), number: 1, printedRevision: REV, levels: [2], sheets: T20.map((sheetId) => ({ sheetId, attempt: 1, items: 10 })) }],
  };
  await seeder.seed(family);
  for (const sheetId of T20) {
    seeder.seedResult(family.childId, { workbookId: family.books[0].workbookId, printedRevision: REV, sheetId, attempt: 1, itemsTotal: 10, itemsScored: 10, mistakes: 0, result: "mastered", marksVersion: 1 });
  }
  const state: ChildBankState = { childId: family.childId, levelId: "level-2", startSheetId: T20[0], levelTestState: "issued", pagesRequest: "more" };
  await store.saveChildState(state);
  const tests = memoryLevelTestStore();
  const input = (more: Partial<RecordLevelTestInput> = {}): RecordLevelTestInput => ({
    childId: family.childId, snapshot: LEVEL, levelConfig: LEVEL_7_ON, attempt: 1, items, groups, marks: marks(thirteenWrong),
    timeLog: { start: "9:05", finish: "10:17" }, struggleSheetIds: [], nextLevel: NEXT, ...more,
  });
  return { store, tests, family, state, input, deps: { books: store, tests } };
}

describe.each(adapters)("the result of a level test on the %s store", (_name, make) => {
  it("moves a child who passes to the first sheet of the next level, keeps the time taken, and plans the next book from there", async () => {
    const c = await child(make);
    const outcome = await recordLevelTest(c.deps, c.input());
    expect(outcome).toMatchObject({ status: "recorded", outcome: "pass", minutesTaken: 72 });
    expect(await c.store.childState(c.family.childId, "level-2")).toEqual({ ...c.state, levelTestState: "passed" });
    expect(await c.store.childState(c.family.childId, "level-3")).toEqual({
      childId: c.family.childId, levelId: "level-3", startSheetId: "next-topic-1-sheet-1", levelTestState: "not-due", pagesRequest: "more",
    });
    expect(await c.tests.result(c.family.childId, "level-2", 1)).toMatchObject({ outcome: "pass", right: 87, marked: 100, passPercent: 80, minutesTaken: 72, practice: [] });

    const where = await childPosition(c.store, c.family.childId, NEXT);
    if (!where.ok) throw new Error(where.problems.join("\n"));
    expect(where.queue[0]).toEqual({ sheetId: "next-topic-1-sheet-1", attempt: 1, reason: "new" });
    const next = planNextBook({ bookId: "book-2", childId: c.family.childId, snapshot: NEXT, position: where, pagesPerDay: 8, days: 1, qrTokens: Array.from({ length: 8 }, (_, i) => `qr-${i}`) });
    expect(next.ok && next.request.sheets.map((s) => s.sheetId)).toEqual(["next-topic-1-sheet-1", "next-topic-1-sheet-2", "next-topic-1-sheet-3", "next-topic-1-sheet-4"]);

    // The same result again changes nothing.
    expect(await recordLevelTest(c.deps, c.input())).toMatchObject({ status: "existing", outcome: "pass" });
    expect(c.tests.rows).toHaveLength(1);
  });

  it("fails the same 87% at a 90% pass mark: the level stays open, failed, with the practice of its missed topics", async () => {
    const c = await child(make);
    const outcome = await recordLevelTest(c.deps, c.input({ levelConfig: LEVELS_1_TO_6, marks: marks({ ...thirteenWrong, 3: 3, 20: 2 }) }));
    expect(outcome).toMatchObject({ status: "recorded", outcome: "fail", missedTopicIds: ["topic-3", "topic-20"] });
    expect(await c.store.childState(c.family.childId, "level-2")).toEqual({ ...c.state, levelTestState: "failed" });
    expect(await c.store.childState(c.family.childId, "level-3")).toBe(null);
    // Topic 3 is below the start sheet: its last two sheets, new. Topic 20 was studied and none of it struggled: its last two again.
    expect((await c.tests.result(c.family.childId, "level-2", 1))?.practice).toEqual([
      { sheetId: "topic-20-sheet-9", attempt: 2, reason: "repeat" }, { sheetId: "topic-20-sheet-10", attempt: 2, reason: "repeat" },
      { sheetId: "topic-3-sheet-9", attempt: 1, reason: "new" }, { sheetId: "topic-3-sheet-10", attempt: 1, reason: "new" },
    ]);
    expect(outcome.status === "recorded" && outcome.teamNotices).toEqual([expect.stringMatching(/failed .* missed topics 2-3 and 2-20/)]);
  });

  it("keeps a test with under 80% marked as unknown, with its time taken and a notice, and moves nothing", async () => {
    const c = await child(make);
    const outcome = await recordLevelTest(c.deps, c.input({ marks: marks({}, 21) }));
    expect(outcome).toMatchObject({ status: "recorded", outcome: "unknown", minutesTaken: 72, teamNotices: [expect.stringMatching(/79 of its 100 questions marked/)] });
    expect(await c.store.childState(c.family.childId, "level-2")).toEqual(c.state);
    expect(await c.store.childState(c.family.childId, "level-3")).toBe(null);
    expect(await c.tests.result(c.family.childId, "level-2", 1)).toMatchObject({ outcome: "unknown", minutesTaken: 72, practice: [] });
    // Once the rest is marked, the test has its result.
    expect(await recordLevelTest(c.deps, c.input())).toMatchObject({ status: "recorded", outcome: "pass" });
  });

  it("closes the last level on a pass with a notice, notes a time it cannot read, and refuses a level that is not open", async () => {
    const c = await child(make);
    const outcome = await recordLevelTest(c.deps, c.input({ nextLevel: null, timeLog: { start: "", finish: "" } }));
    expect(outcome).toMatchObject({ status: "recorded", outcome: "pass", minutesTaken: null });
    expect(outcome.status === "recorded" && outcome.teamNotices).toEqual([
      "The level test (attempt 1): the start and finish time could not be read, so no time taken is kept.",
      'The child passed the level test of the last level ("level-2"): there is no next level to move up to.',
    ]);
    expect(await c.store.childState(c.family.childId, "level-2")).toEqual({ ...c.state, levelTestState: "passed" });
    expect(await recordLevelTest(c.deps, c.input({ attempt: 2 }))).toEqual({ status: "refused", reason: 'The level "level-2" is not open for the child: its level test is passed.' });
  });

  it("makes the move of a kept pass again when it was cut short before the bank state was written", async () => {
    const c = await child(make);
    await recordLevelTest(c.deps, c.input());
    await c.store.saveChildState(c.state);
    expect(await recordLevelTest(c.deps, c.input())).toMatchObject({ status: "existing", outcome: "pass" });
    expect(await c.store.childState(c.family.childId, "level-2")).toEqual({ ...c.state, levelTestState: "passed" });
    expect((await c.store.childState(c.family.childId, "level-3"))?.startSheetId).toBe("next-topic-1-sheet-1");
  });

  it("refuses a missing start sheet or same-level nextLevel, and does not overwrite a winning pass on a racing fail", async () => {
    const c = await child(make);
    expect(await recordLevelTest(c.deps, c.input({ nextLevel: LEVEL }))).toEqual({
      status: "refused", reason: 'The next level cannot be the same level "level-2".',
    });
    await c.store.saveChildState({ ...c.state, startSheetId: "retired-sheet" });
    expect(await recordLevelTest(c.deps, c.input())).toEqual({
      status: "refused", reason: 'The level "level-2" has no start sheet "retired-sheet".',
    });
    await c.store.saveChildState(c.state);
    // Simulate a concurrent pass winning saveResult right before a fail attempts to save.
    const racingTests = {
      result: (childId: string, levelId: string, attempt: number) => c.tests.result(childId, levelId, attempt),
      saveResult: async () => {
        await recordLevelTest(c.deps, c.input());
        return "existing" as const;
      },
    };
    const raced = await recordLevelTest({ books: c.store, tests: racingTests }, c.input({ levelConfig: LEVELS_1_TO_6, marks: marks({ ...thirteenWrong, 20: 2 }) }));
    expect(raced).toMatchObject({ status: "existing", outcome: "pass" });
    expect(await c.store.childState(c.family.childId, "level-2")).toEqual({ ...c.state, levelTestState: "passed" });
  });

  it("never lets a retry of an older failure overwrite a newer pass, or overwrites an existing next-level row", async () => {
    const c = await child(make);
    // Attempt 1 fails, attempt 2 passes (opening level-3), then attempt 1 is retried.
    expect(await recordLevelTest(c.deps, c.input({ attempt: 1, levelConfig: LEVELS_1_TO_6, marks: marks({ ...thirteenWrong, 20: 2 }) }))).toMatchObject({ status: "recorded", outcome: "fail" });
    expect(await recordLevelTest(c.deps, c.input({ attempt: 2 }))).toMatchObject({ status: "recorded", outcome: "pass" });
    // Customize level-3 state to verify a later pass retry never overwrites an already-present next-level row.
    await c.store.saveChildState({ childId: c.family.childId, levelId: "level-3", startSheetId: "next-topic-1-sheet-1", levelTestState: "due", pagesRequest: "fewer" });

    expect(await recordLevelTest(c.deps, c.input({ attempt: 1, levelConfig: LEVELS_1_TO_6, marks: marks({ ...thirteenWrong, 20: 2 }) }))).toMatchObject({ status: "existing", outcome: "fail" });
    expect(await c.store.childState(c.family.childId, "level-2")).toEqual({ ...c.state, levelTestState: "passed" });
    expect(await c.store.applyLevelTestState({ childId: c.family.childId, levelId: "level-2", outcome: "fail" })).toBe("already-passed");

    expect(await recordLevelTest(c.deps, c.input({ attempt: 2 }))).toMatchObject({ status: "existing", outcome: "pass" });
    expect(await c.store.childState(c.family.childId, "level-3")).toEqual({
      childId: c.family.childId, levelId: "level-3", startSheetId: "next-topic-1-sheet-1", levelTestState: "due", pagesRequest: "fewer",
    });
  });
});
