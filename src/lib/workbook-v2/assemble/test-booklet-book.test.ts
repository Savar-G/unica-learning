// A synthetic child who masters the last sheet of the level (UNI-254): the next delivery holds the review of their
// struggle list and the level test booklet, each built by the same pure build and passing the three checks of each book.
import { describe, expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import { buildBook, type BuiltBook } from "../build/build-book";
import { fakeRenderer } from "../testing/fake-renderer";
import { lateStartSnapshot, LATE_START_SHEETS_PER_TOPIC, LATE_START_TOPICS } from "../testing/late-start";
import { position, type IssuedSheet, type SheetResultRecord } from "./position";
import { planLevelEnd, type LevelEndInput } from "./test-booklet";

const RAW = lateStartSnapshot();
const read = validateSnapshot(structuredClone(RAW));
if (!read.ok) throw new Error(read.problems.join("\n"));
const LEVEL = read.snapshot;
const sheets = Array.from({ length: LATE_START_SHEETS_PER_TOPIC }, (_, s) => `topic-${LATE_START_TOPICS}-sheet-${s + 1}`);
const tokens = (count: number, prefix: string) => Array.from({ length: count }, (_, i) => `${prefix}-${String(i + 1).padStart(3, "0")}`);
const config = { pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90 };

/**
 * The child starts at the last topic. Book 1 has its 10 sheets; sheets 2 and 4 fail, and fail again in book 2, so both are
 * on the struggle list (2 repeats each); book 3 repeats them and they pass. Every sheet of the level from the start sheet
 * now has a mastered result.
 */
const issued: IssuedSheet[] = [
  ...sheets.map((id, i): IssuedSheet => ({ bookId: "book-1", bookNumber: 1, sheetId: id, attempt: 1, pages: [2 * i + 1, 2 * i + 2] })),
  ...[1, 3].flatMap((s, i): IssuedSheet[] => [
    { bookId: "book-2", bookNumber: 2, sheetId: sheets[s], attempt: 2, pages: [2 * i + 1, 2 * i + 2], reason: "repeat" },
    { bookId: "book-3", bookNumber: 3, sheetId: sheets[s], attempt: 3, pages: [2 * i + 1, 2 * i + 2], reason: "repeat" },
  ]),
];
const mark = (s: IssuedSheet, kind: SheetResultRecord["result"]): SheetResultRecord =>
  ({ bookId: s.bookId, sheetId: s.sheetId, attempt: s.attempt, result: kind, itemsScored: 40, mistakes: kind === "mastered" ? 1 : 12 });
const results = issued.map((s) => mark(s, (s.sheetId === sheets[1] || s.sheetId === sheets[3]) && s.attempt < 3 ? "repeat" : "mastered"));
const where = position({ childId: "child-1", startSheetId: sheets[0] }, issued, [], results, LEVEL);
const struggle = [sheets[1], sheets[3]];

const input = (more: Partial<LevelEndInput> = {}): LevelEndInput => ({
  childId: "child-1", snapshot: RAW, position: where, issued, struggleSheetIds: struggle, levelConfig: config,
  review: { bookId: "book-4", qrTokens: tokens(4, "review") },
  booklet: { bookId: "book-4-test", qrTokens: tokens(20, "test") },
  ...more,
});

async function built(book: { input: { snapshot: unknown; book: unknown }; checks: Parameters<typeof buildBook>[2] }): Promise<BuiltBook> {
  const result = await buildBook(book.input, fakeRenderer(), book.checks);
  if (result.status !== "built") throw new Error(result.problems.join("\n"));
  return result;
}

describe("the book after the last mastered sheet of the level", () => {
  it("holds the struggle review as repeats and the level test as its own booklet, each passing the three checks", async () => {
    const plan = planLevelEnd(input());
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.review?.sheets.map(({ sheetId, attempt, reason }) => ({ sheetId, attempt, reason }))).toEqual([
      { sheetId: sheets[1], attempt: 4, reason: "repeat" }, { sheetId: sheets[3], attempt: 4, reason: "repeat" },
    ]);

    const review = await built(plan.review!);
    // The review prints the sheets again, as repeats: their own bank pages, each with its attempt.
    expect(review.pages.map(({ model }) => [model.sheetId, model.attempt, model.side])).toEqual([
      [sheets[1], 4, "front"], [sheets[1], 4, "back"], [sheets[3], 4, "front"], [sheets[3], 4, "back"],
    ]);
    expect(review.items.every((item) => item.id.split("/")[1] === "4")).toBe(true);

    const booklet = await built(plan.booklet);
    expect(booklet.record.snapshot.id).not.toBe(review.record.snapshot.id);
    // 20 pages, one item group of 5 questions for each of the 20 topics: 100 questions.
    expect(booklet.pages).toHaveLength(20);
    expect(booklet.items).toHaveLength(100);
    expect(plan.booklet.groups.map((g) => g.items)).toEqual(Array(LATE_START_TOPICS).fill(5));
    // Its own page ids and QR texts, never those of the review.
    const reviewIds = new Set(review.pages.map((p) => p.model.id));
    expect(booklet.pages.some((p) => reviewIds.has(p.model.id))).toBe(false);
    expect(booklet.pages.map((p) => p.model.qr)).toEqual(tokens(20, "test"));
    // A start and finish time on its first page, no other capture on any page: no score box and no time limit.
    expect(booklet.pages[0].model.captures.map((c) => ({ kind: c.kind, fields: c.fields.map((f) => f.name) }))).toEqual([{ kind: "time-log", fields: ["start", "finish"] }]);
    expect(booklet.pages.slice(1).every((p) => p.model.captures.length === 0)).toBe(true);
    expect(booklet.pages.map((p) => p.model.page)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(plan.booklet.passPercent).toBe(90);
  });

  it("gives the questions of the booklet new numbers on a retest, a later attempt of its own sheets", async () => {
    const first = planLevelEnd(input());
    const again = planLevelEnd(input({ booklet: { bookId: "book-6-test", qrTokens: tokens(20, "again"), attempt: 2 } }));
    if (!first.ok || !again.ok) throw new Error("not planned");
    const [a, b] = await Promise.all([built(first.booklet), built(again.booklet)]);
    expect(b.pages[0].model.id).toMatch(/\/2\/front$/);
    const questions = (book: BuiltBook) => book.items.map((item) => JSON.stringify(item.question));
    expect(questions(b)).not.toEqual(questions(a));
  });

  it("stops a booklet whose drawing is wrong: the three checks of each book judge it too", async () => {
    const plan = planLevelEnd(input());
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const result = await buildBook(plan.booklet.input, fakeRenderer({ render: (out) => { out.images.pop(); } }), plan.booklet.checks);
    expect(result.status).toBe("failed");
    expect(result.status === "failed" && result.findings?.some((f) => f.check === "layout")).toBe(true);
  });

  it("holds the booklet alone when the struggle list is empty", () => {
    const plan = planLevelEnd(input({ struggleSheetIds: [], review: { bookId: "book-4", qrTokens: [] } }));
    expect(plan.ok && plan.review).toBe(null);
  });

  it("evens an odd review with one practice-only sheet, the mastered sheet nearest the end of the level, and builds it (UNI-328)", async () => {
    const plan = planLevelEnd(input({ struggleSheetIds: [sheets[1]] }));
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.review?.sheets.map(({ sheetId, attempt, reason, day }) => ({ sheetId, attempt, reason, day }))).toEqual([
      { sheetId: sheets[1], attempt: 4, reason: "repeat", day: 1 }, { sheetId: sheets[9], attempt: 2, reason: "practice", day: 1 },
    ]);
    expect(plan.review?.request.sheets.map((s) => s.practice)).toEqual([undefined, true]);
    // The cover counts the repeat, not the practice sheet.
    expect(plan.review?.coverFacts.days.map((d) => d.repeatCount)).toEqual([1]);
    const review = await built(plan.review!);
    expect(review.pages.map(({ model }) => [model.sheetId, model.attempt, model.side])).toEqual([
      [sheets[1], 4, "front"], [sheets[1], 4, "back"], [sheets[9], 2, "front"], [sheets[9], 2, "back"],
    ]);
    // A struggle sheet that is itself the last sheet of the level is never its own practice sheet.
    const last = planLevelEnd(input({ struggleSheetIds: [sheets[9]], issued: [...issued, { sheetId: sheets[9], attempt: 2 }] }));
    expect(last.ok && last.review?.sheets.map((s) => [s.sheetId, s.reason])).toEqual([[sheets[9], "repeat"], [sheets[8], "practice"]]);
    // Its practice sheet comes before its repeat in the level: the level check leaves the practice sheet out of the order.
    if (!last.ok || !last.review) throw new Error("not planned");
    expect((await built(last.review)).pages.map(({ model }) => [model.sheetId, model.attempt])).toEqual([
      [sheets[9], 3], [sheets[9], 3], [sheets[8], 2], [sheets[8], 2],
    ]);
  });

  it("refuses before every sheet is mastered, an odd review with no sheet to practise, and QR texts of the wrong count", () => {
    const early = position({ childId: "child-1", startSheetId: sheets[0] }, issued.slice(0, 10), [], results.slice(0, 10), LEVEL);
    expect(planLevelEnd(input({ position: early }))).toEqual({ ok: false, problems: [expect.stringMatching(/^The level test is not due/)] });
    expect(planLevelEnd(input({ struggleSheetIds: [sheets[1]], position: { ...where, practice: [] } as typeof where }))).toEqual({ ok: false, problems: [
      "The struggle review has 1 sheet, and no mastered sheet is left to add as a practice-only sheet to make an even book.",
    ] });
    expect(planLevelEnd(input({ booklet: { bookId: "book-4-test", qrTokens: tokens(18, "t") } }))).toEqual({ ok: false, problems: [
      expect.stringMatching(/10 sheets, so it needs exactly 20 QR texts, and it has 18/),
    ] });
  });

  it("refuses a struggle review larger than MAX_SHEETS instead of returning an unbuildable plan", () => {
    const allSheets = [...LEVEL.sheets.keys()];
    const bigIssued: IssuedSheet[] = allSheets.map((id, i) => ({
      bookId: `book-${Math.floor(i / 50) + 1}`, bookNumber: Math.floor(i / 50) + 1, sheetId: id, attempt: 1,
      pages: [2 * (i % 50) + 1, 2 * (i % 50) + 2],
    }));
    const bigResults = bigIssued.map((s) => mark(s, "mastered"));
    const bigWhere = position({ childId: "child-1" }, bigIssued, [], bigResults, LEVEL);
    const sixty = allSheets.slice(0, 60);
    expect(planLevelEnd(input({
      position: bigWhere, issued: bigIssued, struggleSheetIds: sixty,
      review: { bookId: "book-9", qrTokens: tokens(120, "big") },
    }))).toEqual({ ok: false, problems: [
      "The struggle review has 60 sheets, and a book has at most 58 sheets (116 pages and 4 cover pages, 120 in all).",
    ] });
  });
});
