// The practice after a failed level test (UNI-255, UNI-168, D-392) with invented marks, for a child who studied the whole
// level and for one who started mid-level: the missed topics' sheets, the practice book built by the same pure build and
// passing the three checks of each book, and the fresh full retest once the practice is mastered.
import { describe, expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import { buildBook, type BuiltBook } from "../build/build-book";
import { fakeRenderer } from "../testing/fake-renderer";
import { lateStartSnapshot, LATE_START_SHEETS_PER_TOPIC, LATE_START_TOPICS } from "../testing/late-start";
import { position, type IssuedSheet, type QueueEntry, type SheetResultRecord } from "./position";
import type { LevelTestResult, TopicResult } from "./level-test-result";
import { levelTestPracticeEntries, levelTestRetestDue, planLevelRetest, planLevelTestPractice, practiceProgress, type LevelTestPracticeInput } from "./level-test-practice";
import { planLevelEnd } from "./test-booklet";

const RAW = lateStartSnapshot();
const read = validateSnapshot(structuredClone(RAW));
if (!read.ok) throw new Error(read.problems.join("\n"));
const LEVEL = read.snapshot;
const id = (topic: number, sheet: number) => `topic-${topic}-sheet-${sheet}`;
const topicSheets = (t: number) => Array.from({ length: LATE_START_SHEETS_PER_TOPIC }, (_, s) => id(t, s + 1));
const tokens = (count: number, prefix: string) => Array.from({ length: count }, (_, i) => `${prefix}-${String(i + 1).padStart(3, "0")}`);
const config = { pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90 };
const mark = (s: Pick<IssuedSheet, "bookId" | "sheetId" | "attempt">, kind: SheetResultRecord["result"]): SheetResultRecord =>
  ({ bookId: s.bookId, sheetId: s.sheetId, attempt: s.attempt, result: kind, itemsScored: 40, mistakes: kind === "mastered" ? 1 : 12 });

/**
 * A child who starts at `startTopic` and works every sheet from there to the end of the level in books of 50 sheets. The
 * `struggled` sheets fail twice (attempt 1, and attempt 2 in book 10) and pass at attempt 3 (book 11), so they are on the
 * struggle list. Every sheet from the start sheet then has a mastered result: the level test is due.
 */
function studied(startTopic: number, struggled: readonly string[]) {
  const sheets = Array.from({ length: LATE_START_TOPICS - startTopic + 1 }, (_, t) => topicSheets(startTopic + t)).flat();
  const issued: IssuedSheet[] = [
    ...sheets.map((sheetId, i): IssuedSheet => ({ bookId: `book-${Math.floor(i / 50) + 1}`, bookNumber: Math.floor(i / 50) + 1, sheetId, attempt: 1, pages: [2 * (i % 50) + 1, 2 * (i % 50) + 2] })),
    ...struggled.flatMap((sheetId, i): IssuedSheet[] => [2, 3].map((attempt) => ({ bookId: `book-${8 + attempt}`, bookNumber: 8 + attempt, sheetId, attempt, pages: [2 * i + 1, 2 * i + 2], reason: "repeat" }))),
  ];
  const results = issued.map((s) => mark(s, struggled.includes(s.sheetId) && s.attempt < 3 ? "repeat" : "mastered"));
  const state = { childId: "child-1", ...(startTopic > 1 ? { startSheetId: id(startTopic, 1) } : {}) };
  const where = position(state, issued, [], results, LEVEL);
  if (!where.ok) throw new Error(where.problems.join("\n"));
  return { issued, results, where, state };
}

/** A failed test that missed these topics, each named with whether the child studied it. */
const failed = (missed: Record<number, boolean>): Pick<LevelTestResult, "outcome" | "attempt" | "topics"> => ({
  outcome: "fail", attempt: 1,
  topics: Array.from({ length: LATE_START_TOPICS }, (_, i): TopicResult => {
    const t = i + 1;
    const isMissed = Object.hasOwn(missed, t);
    return { topic: { id: `topic-${t}`, code: `2-${t}`, title: `Invented topic ${t}` }, studied: missed[t] ?? true, items: 5, right: isMissed ? 2 : 5, wrong: isMissed ? 3 : 0, blank: 0, unmarked: 0, maxMistakes: 1, missed: isMissed };
  }),
});

async function built(book: { input: { snapshot: unknown; book: unknown }; checks: Parameters<typeof buildBook>[2] }): Promise<BuiltBook> {
  const result = await buildBook(book.input, fakeRenderer(), book.checks);
  if (result.status !== "built") throw new Error(result.problems.join("\n"));
  return result;
}
const brief = (sheets: readonly QueueEntry[]) => sheets.map(({ sheetId, attempt, reason }) => [sheetId, attempt, reason]);

describe("the practice after a failed level test (UNI-255, D-392)", () => {
  it("practises a studied missed topic's struggle sheets as repeats, and its last 2 sheets when none struggled (whole level)", () => {
    const child = studied(1, [id(4, 3), id(4, 7), id(9, 2)]);
    const entries = levelTestPracticeEntries({ mark: failed({ 4: true, 6: true }), snapshot: LEVEL, issued: child.issued, struggleSheetIds: [id(4, 3), id(4, 7), id(9, 2)], levelConfig: config });
    expect(entries).toEqual([
      { sheetId: id(4, 3), attempt: 4, reason: "repeat" }, { sheetId: id(4, 7), attempt: 4, reason: "repeat" },
      // Topic 6 passed every sheet the first time, then slipped on the test: its last two (harder) sheets, again.
      { sheetId: id(6, 9), attempt: 2, reason: "repeat" }, { sheetId: id(6, 10), attempt: 2, reason: "repeat" },
    ]);
  });

  it("builds the practice of a child who studied the whole level, evened with a practice-only sheet, through the three checks", async () => {
    const struggled = [id(4, 3), id(4, 7), id(9, 2)];
    const child = studied(1, struggled);
    const plan = planLevelTestPractice({
      childId: "child-1", snapshot: RAW, position: child.where, issued: child.issued, struggleSheetIds: struggled, levelConfig: config,
      mark: failed({ 4: true, 6: true, 9: true }), practice: { bookId: "book-12", qrTokens: tokens(12, "practice") },
    });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(brief(plan.practice!.sheets)).toEqual([
      [id(4, 3), 4, "repeat"], [id(4, 7), 4, "repeat"], [id(6, 9), 2, "repeat"], [id(6, 10), 2, "repeat"], [id(9, 2), 4, "repeat"], [id(20, 10), 2, "practice"],
    ]);
    const book = await built(plan.practice!);
    expect(book.pages).toHaveLength(12);
  });

  it("practises a missed topic below the start sheet with its last 2 sheets, new, or as many as the config says", () => {
    const child = studied(12, []);
    const input = { mark: failed({ 3: false, 7: false }), snapshot: LEVEL, issued: child.issued, struggleSheetIds: [], levelConfig: config };
    expect(levelTestPracticeEntries(input)).toEqual([id(3, 9), id(3, 10), id(7, 9), id(7, 10)].map((sheetId) => ({ sheetId, attempt: 1, reason: "new" })));
    expect(levelTestPracticeEntries({ ...input, levelConfig: { ...config, testPracticeSheetsPerTopic: 3 } })).toEqual(
      [id(3, 8), id(3, 9), id(3, 10), id(7, 8), id(7, 9), id(7, 10)].map((sheetId) => ({ sheetId, attempt: 1, reason: "new" })));
  });

  it("builds the practice of a mid-level starter, repeats first, an odd count evened with a practice-only sheet, through the three checks", async () => {
    const struggled = [id(12, 4)];
    const child = studied(12, struggled);
    const input: LevelTestPracticeInput = {
      childId: "child-1", snapshot: RAW, position: child.where, issued: child.issued, struggleSheetIds: struggled, levelConfig: config,
      mark: failed({ 3: false, 12: true, 15: true }), practice: { bookId: "book-13", qrTokens: tokens(12, "practice") },
    };
    const plan = planLevelTestPractice(input);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(brief(plan.entries)).toEqual([
      [id(12, 4), 4, "repeat"], [id(15, 9), 2, "repeat"], [id(15, 10), 2, "repeat"], [id(3, 9), 1, "new"], [id(3, 10), 1, "new"],
    ]);
    // Five sheets: the mastered sheet nearest the end of the level ends the book as a practice-only sheet.
    expect(brief(plan.practice!.sheets)).toEqual([...brief(plan.entries), [id(20, 10), 2, "practice"]]);
    expect(plan.practice!.request.sheets.at(-1)?.practice).toBe(true);
    const book = await built(plan.practice!);
    expect(book.pages.map(({ model }) => [model.sheetId, model.attempt, model.side]).filter((_, i) => i % 2 === 0)).toEqual(
      brief(plan.practice!.sheets).map(([sheetId, attempt]) => [sheetId, attempt, "front"]));
    expect(book.pages.map((p) => p.model.qr)).toEqual(tokens(12, "practice"));
  });

  it("asks for the retest, a fresh full booklet at attempt 2 with new numbers, once every practice sheet is mastered", async () => {
    const child = studied(12, []);
    const entries = levelTestPracticeEntries({ mark: failed({ 3: false, 15: true }), snapshot: LEVEL, issued: child.issued, struggleSheetIds: [], levelConfig: config });
    if (typeof entries[0] === "string") throw new Error(entries.join("\n"));
    const plan = entries as QueueEntry[];
    // Not yet: the practice is not issued, though every studied sheet is mastered.
    expect(levelTestRetestDue(child.where, practiceProgress(plan, child.issued, child.results))).toBe(false);

    const practice: IssuedSheet[] = plan.map((e, i) => ({ bookId: "book-13", bookNumber: 13, sheetId: e.sheetId, attempt: e.attempt, pages: [2 * i + 1, 2 * i + 2], ...(e.attempt > 1 ? { reason: "repeat" as const } : {}) }));
    const issued = [...child.issued, ...practice];
    // One below-start sheet fails: it is practised again, at its next attempt, and the retest waits.
    const halfway = [...child.results, ...practice.map((s) => mark(s, s.sheetId === id(3, 10) ? "repeat" : "mastered"))];
    const progress = practiceProgress(plan, issued, halfway);
    expect(progress.due).toEqual([{ sheetId: id(3, 10), attempt: 2, reason: "repeat" }]);
    const where = position(child.state, issued, [], halfway, LEVEL);
    expect(levelTestRetestDue(where, progress)).toBe(false);

    const results = [...child.results, ...practice.map((s) => mark(s, "mastered"))];
    const after = position(child.state, issued, [], results, LEVEL);
    const done = practiceProgress(plan, issued, results);
    expect(done).toEqual({ done: plan.map((e) => e.sheetId), due: [], waiting: [] });
    expect(levelTestRetestDue(after, done)).toBe(true);

    const retest = planLevelRetest({
      childId: "child-1", snapshot: RAW, position: after, issued, results, plan, levelConfig: config, failedAttempt: 1,
      booklet: { bookId: "book-14-test", qrTokens: tokens(20, "retest") },
    });
    const first = planLevelEnd({
      childId: "child-1", snapshot: RAW, position: child.where, issued: child.issued, struggleSheetIds: [], levelConfig: config,
      review: { bookId: "book-12", qrTokens: [] }, booklet: { bookId: "book-12-test", qrTokens: tokens(20, "test") },
    });
    if (!retest.ok || !first.ok) throw new Error("not planned");
    expect(retest.review).toBe(null);
    expect(retest.teamNotices).toEqual(["The failed level test (attempt 1) has its practice mastered (4 sheets): the fresh full retest is attempt 2."]);
    expect(retest.booklet.request.sheets.every((s) => s.attempt === 2)).toBe(true);
    const [a, b] = await Promise.all([built(first.booklet), built(retest.booklet)]);
    expect(b.items).toHaveLength(100);
    expect(b.items.map((item) => JSON.stringify(item.question))).not.toEqual(a.items.map((item) => JSON.stringify(item.question)));
  });

  it("refuses a retest before the practice is mastered, and a plan for a test that did not fail", () => {
    const child = studied(12, []);
    expect(planLevelRetest({
      childId: "child-1", snapshot: RAW, position: child.where, issued: child.issued, results: child.results, levelConfig: config, failedAttempt: 1,
      plan: [{ sheetId: id(3, 10), attempt: 1, reason: "new" }], booklet: { bookId: "book-14-test", qrTokens: tokens(20, "retest") },
    })).toEqual({ ok: false, problems: ["The retest is not due: a practice sheet of the failed level test has no mastered result, or a sheet from the start sheet has none."] });
    expect(levelTestPracticeEntries({ mark: { ...failed({}), outcome: "pass" }, snapshot: LEVEL, issued: child.issued, struggleSheetIds: [], levelConfig: config })).toEqual([
      "Only a failed level test has practice, and this one is a pass.",
    ]);
  });

  it("plans no practice for a failed test that missed no topic, with a notice: the retest is due at once", () => {
    const child = studied(12, []);
    const plan = planLevelTestPractice({
      childId: "child-1", snapshot: RAW, position: child.where, issued: child.issued, struggleSheetIds: [], levelConfig: config,
      mark: failed({}), practice: { bookId: "book-13", qrTokens: [] },
    });
    expect(plan).toEqual({ ok: true, entries: [], books: [], practice: null, teamNotices: [expect.stringMatching(/missed no topic/)] });
    expect(levelTestRetestDue(child.where, practiceProgress([], child.issued, child.results))).toBe(true);
  });

  it("splits practice plans over MAX_SHEETS (e.g. 20 missed topics x 3 sheets = 60) into balanced whole books while keeping all entries", async () => {
    const child = studied(12, []);
    const allTwenty: Record<number, boolean> = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, true]));
    const threePerTopic = { ...config, testPracticeSheetsPerTopic: 3 };
    // Refuses when caller supplies only 1 book for a 60-sheet plan.
    expect(planLevelTestPractice({
      childId: "child-1", snapshot: RAW, position: child.where, issued: child.issued, struggleSheetIds: [], levelConfig: threePerTopic,
      mark: failed(allTwenty), practice: { bookId: "book-13", qrTokens: tokens(120, "p") },
    })).toEqual({ ok: false, problems: [expect.stringMatching(/60 sheets and needs 2 books \(60, 60 pages\)/)] });

    const plan = planLevelTestPractice({
      childId: "child-1", snapshot: RAW, position: child.where, issued: child.issued, struggleSheetIds: [], levelConfig: threePerTopic,
      mark: failed(allTwenty),
      practice: [
        { bookId: "book-13", qrTokens: tokens(60, "p1") },
        { bookId: "book-14", qrTokens: tokens(60, "p2") },
      ],
    });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.entries).toHaveLength(60);
    expect(plan.books).toHaveLength(2);
    expect(plan.books.map((b) => b.sheets.length)).toEqual([30, 30]);
    expect(plan.books.flatMap((b) => b.sheets.map((s) => s.sheetId))).toEqual(plan.entries.map((e) => e.sheetId));
    const [b1, b2] = await Promise.all([built(plan.books[0]), built(plan.books[1])]);
    expect([b1.pages.length, b2.pages.length]).toEqual([60, 60]);
  });

  it("never reuses a sheet from an earlier split practice book as the final book's padding (59 sheets -> 30 + 29 + 1 distinct practice)", () => {
    // Full-level starter with 59 struggle sheets including the final sheets of the level (topics 15-20 = 60 minus 1).
    const fiftyNine = Array.from({ length: 6 }, (_, t) => Array.from({ length: 10 }, (_, s) => id(15 + t, s + 1))).flat().slice(1);
    const child = studied(1, fiftyNine);
    const missedTopics: Record<number, boolean> = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [15 + i, true]));
    const plan = planLevelTestPractice({
      childId: "child-1", snapshot: RAW, position: child.where, issued: child.issued, struggleSheetIds: fiftyNine, levelConfig: config,
      mark: failed(missedTopics),
      practice: [
        { bookId: "book-25", qrTokens: tokens(60, "o1") },
        { bookId: "book-26", qrTokens: tokens(60, "o2") },
      ],
    });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.entries).toHaveLength(59);
    expect(plan.books).toHaveLength(2);
    expect(plan.books.map((b) => b.sheets.length)).toEqual([30, 30]);
    const padding = plan.books[1].sheets.at(-1)!;
    expect(padding.reason).toBe("practice");
    const book1Ids = new Set(plan.books[0].sheets.map((s) => s.sheetId));
    expect(book1Ids.has(padding.sheetId)).toBe(false);
    const allAttempts = plan.books.flatMap((b) => b.sheets.map((s) => `${s.sheetId}/${s.attempt}`));
    expect(new Set(allAttempts).size).toBe(allAttempts.length);
  });
});
