// The level test from the child's start sheet (UNI-328): a child who starts mid-level reaches the level test once every
// sheet from the start sheet to the end of the level has a mastered result. An odd number of sheets to repeat at the end of
// the level gets one practice-only sheet, so the book stays even; that sheet never causes a repeat and its pages are left
// out of the scan coverage of its book. Invented level, invented child.
import { describe, expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import { buildBook, wholeBook } from "../build/build-book";
import { fakeRenderer } from "../testing/fake-renderer";
import { lateStartSnapshot, LATE_START_SHEETS_PER_TOPIC } from "../testing/late-start";
import { planEndingBook, planNextBook } from "./plan-book";
import { position, type ChildPosition, type IssuedSheet, type PositionOutcome, type ScanReceipt, type SheetResultRecord } from "./position";
import { testBookletDue } from "./test-booklet";

const RAW = lateStartSnapshot();
const read = validateSnapshot(structuredClone(RAW));
if (!read.ok) throw new Error(read.problems.join("\n"));
const LEVEL = read.snapshot;
const topic = (t: number) => Array.from({ length: LATE_START_SHEETS_PER_TOPIC }, (_, s) => `topic-${t}-sheet-${s + 1}`);
const T20 = topic(20);
const tokens = (count: number, prefix: string) => Array.from({ length: count }, (_, i) => `${prefix}-${String(i + 1).padStart(3, "0")}`);

const book = (bookId: string, bookNumber: number, ids: readonly string[], attempt = 1): IssuedSheet[] =>
  ids.map((sheetId, i) => ({ bookId, bookNumber, sheetId, attempt, pages: [2 * i + 1, 2 * i + 2] }));
const mark = (s: Pick<IssuedSheet, "bookId" | "sheetId" | "attempt">, kind: SheetResultRecord["result"]): SheetResultRecord =>
  ({ bookId: s.bookId, sheetId: s.sheetId, attempt: s.attempt, result: kind, itemsScored: 40, mistakes: kind === "mastered" ? 1 : 12 });
const placed = (where: PositionOutcome): ChildPosition => {
  if (!where.ok) throw new Error(where.problems.join("\n"));
  return where;
};

/** A child who starts at topic 20: book 1 holds its 10 sheets, and sheet 3 fails. */
const start20 = { childId: "child-1", startSheetId: T20[0] };
const book1 = book("book-1", 1, T20);
const book1Marks = book1.map((s) => mark(s, s.sheetId === T20[2] ? "repeat" : "mastered"));

describe("a child who starts at topic 20 and fails one sheet", () => {
  const after1 = placed(position(start20, book1, [], book1Marks, LEVEL));

  it("gets a book of the repeat and one practice-only sheet, so the book stays even", () => {
    expect(after1.queue).toEqual([{ sheetId: T20[2], attempt: 2, reason: "repeat" }]);
    const next = planNextBook({ bookId: "book-2", childId: "child-1", snapshot: LEVEL, position: after1, pagesPerDay: 6, days: 7, qrTokens: tokens(4, "b2") });
    if (!next.ok) throw new Error(next.problems.join("\n"));
    // The practice-only sheet is the mastered sheet nearest the end of the level, at its next attempt, after the repeat.
    expect(next.sheets).toEqual([{ sheetId: T20[2], attempt: 2, reason: "repeat" }, { sheetId: T20[9], attempt: 2, reason: "practice" }]);
    expect(next.request.sheets.map(({ sheetId, attempt, practice, startsDay }) => ({ sheetId, attempt, practice, startsDay }))).toEqual([
      { sheetId: T20[2], attempt: 2, practice: undefined, startsDay: true }, { sheetId: T20[9], attempt: 2, practice: true, startsDay: undefined },
    ]);
  });

  it("builds that book, which passes the three checks of each book as a whole book", async () => {
    const next = planNextBook({ bookId: "book-2", childId: "child-1", snapshot: LEVEL, position: after1, pagesPerDay: 6, days: 7, qrTokens: tokens(4, "b2") });
    if (!next.ok) throw new Error(next.problems.join("\n"));
    const built = await buildBook({ snapshot: RAW, book: next.request }, fakeRenderer(), wholeBook(6));
    if (built.status !== "built") throw new Error(built.problems.join("\n"));
    expect(built.pages.map(({ model }) => [model.sheetId, model.attempt, model.side])).toEqual([
      [T20[2], 2, "front"], [T20[2], 2, "back"], [T20[9], 2, "front"], [T20[9], 2, "back"],
    ]);
  });

  const book2: IssuedSheet[] = [
    { bookId: "book-2", bookNumber: 2, sheetId: T20[2], attempt: 2, pages: [1, 2], reason: "repeat" },
    { bookId: "book-2", bookNumber: 2, sheetId: T20[9], attempt: 2, pages: [3, 4], reason: "practice" },
  ];
  const [repeat, practice] = book2;

  it.each([
    ["marked and passed", [mark(practice, "mastered")]],
    ["marked and failed", [mark(practice, "repeat")]],
    ["marked with too few questions", [mark(practice, "unknown")]],
    ["never scanned", []],
  ] as const)("reaches the level test once the repeat passes, with the practice sheet %s", (_case, practiceMarks) => {
    const where = placed(position(start20, [...book1, ...book2], [{ bookId: "book-2", pageNumber: 1 }, { bookId: "book-2", pageNumber: 2 }],
      [...book1Marks, mark(repeat, "mastered"), ...practiceMarks], LEVEL));
    expect(where.queue).toEqual([]);
    expect(where.assumedPassed).toEqual([]);
    expect(where.done).toEqual(T20);
    expect(testBookletDue(where)).toBe(true);
  });

  it("does not clear the repeat when only the practice sheet is scanned: 0 of the 2 pages that count", () => {
    const receipts: ScanReceipt[] = [{ bookId: "book-2", pageNumber: 3 }, { bookId: "book-2", pageNumber: 4 }];
    const where = placed(position(start20, [...book1, ...book2], receipts, [...book1Marks, mark(practice, "mastered")], LEVEL));
    expect(where.assumedPassed).toEqual([]);
    expect(where.queue).toEqual([{ sheetId: T20[2], attempt: 3, reason: "unscanned" }]);
    expect(where.teamNotices).toEqual([`Sheet "${T20[2]}", attempt 2 (book 2): 0 of 2 pages of the book were scanned, so attempt 3 repeats the sheet one time.`]);
    expect(testBookletDue(where)).toBe(false);
  });

  it("counts the repeat as passed until its marks arrive when its own pages are scanned, and still waits for them", () => {
    const receipts: ScanReceipt[] = [{ bookId: "book-2", pageNumber: 1 }, { bookId: "book-2", pageNumber: 2 }];
    const where = placed(position(start20, [...book1, ...book2], receipts, book1Marks, LEVEL));
    expect(where.assumedPassed).toEqual([{ sheetId: T20[2], attempt: 2, bookId: "book-2" }]);
    expect(testBookletDue(where)).toBe(false);
  });

  it("reopens a practised sheet whose first mark arrives late and fails, at the attempt after the practice", () => {
    const late = book1Marks.map((r) => (r.sheetId === T20[9] ? { ...r, result: "repeat" as const, mistakes: 12 } : r));
    const where = placed(position(start20, [...book1, ...book2], [], [...late, mark(repeat, "mastered"), mark(practice, "mastered")], LEVEL));
    expect(where.queue).toEqual([{ sheetId: T20[9], attempt: 3, reason: "repeat" }]);
    expect(testBookletDue(where)).toBe(false);
  });

  it("never nudges Maya for the fails of a practice sheet", () => {
    const issued: IssuedSheet[] = [...book1, ...book2, { bookId: "book-3", bookNumber: 3, sheetId: T20[9], attempt: 3, pages: [1, 2], reason: "practice" }];
    const marks = [...book1Marks.map((r) => (r.sheetId === T20[9] ? { ...r, result: "repeat" as const } : r)), mark(repeat, "mastered"),
      mark(practice, "repeat"), mark(issued[12], "repeat")];
    const where = placed(position(start20, issued, [], marks, LEVEL));
    expect(where.mayaNudges).toEqual([]);
    expect(where.queue).toEqual([{ sheetId: T20[9], attempt: 4, reason: "repeat" }]);
  });

  it("refuses a practice-only attempt 1: a practice sheet is always a sheet that was issued before", () => {
    const issued: IssuedSheet[] = [{ bookId: "book-1", bookNumber: 1, sheetId: T20[0], attempt: 1, pages: [1, 2], reason: "practice" }];
    expect(position(start20, issued, [], [], LEVEL)).toEqual({ ok: false, problems: [
      `The issued sheet "${T20[0]}", attempt 1: attempt 1 cannot have reason "practice".`,
    ] });
  });
});

describe("the trigger of the level test from the child's start sheet", () => {
  it("reopens a sheet whose mark arrives after the last day and fails", () => {
    const all = book1.map((s) => mark(s, "mastered"));
    expect(testBookletDue(position(start20, book1, [], all, LEVEL))).toBe(true);
    const late = all.map((r) => (r.sheetId === T20[4] ? { ...r, result: "repeat" as const, mistakes: 12 } : r));
    const where = placed(position(start20, book1, [], late, LEVEL));
    expect(where.queue).toEqual([{ sheetId: T20[4], attempt: 2, reason: "repeat" }]);
    expect(testBookletDue(where)).toBe(false);
  });

  it("waits for a child who starts at topic 20, passes 9 sheets and has no scan of the 10th", () => {
    const marks = book1.slice(0, 9).map((s) => mark(s, "mastered"));
    const unscanned = placed(position(start20, book1, [], marks, LEVEL));
    expect(unscanned.queue).toEqual([{ sheetId: T20[9], attempt: 2, reason: "unscanned" }]);
    expect(testBookletDue(unscanned)).toBe(false);
    // With the other 18 pages scanned, the 10th only counts as passed until its marks arrive: it waits too.
    const receipts = Array.from({ length: 18 }, (_, i): ScanReceipt => ({ bookId: "book-1", pageNumber: i + 1 }));
    const assumed = placed(position(start20, book1, receipts, marks, LEVEL));
    expect(assumed.assumedPassed.map((s) => s.sheetId)).toEqual([T20[9]]);
    expect(testBookletDue(assumed)).toBe(false);
  });

  it("lets a child who starts at topic 12 take the level test: the sheets before the start sheet are never needed", () => {
    const sheets = Array.from({ length: 9 }, (_, t) => topic(12 + t)).flat();
    const issued = Array.from({ length: 5 }, (_, b) => book(`book-${b + 1}`, b + 1, sheets.slice(18 * b, 18 * b + 18))).flat();
    const where = placed(position({ childId: "child-1", startSheetId: topic(12)[0] }, issued, [], issued.map((s) => mark(s, "mastered")), LEVEL));
    expect(where.done).toEqual(sheets);
    expect(where.done.some((id) => id.startsWith("topic-11-"))).toBe(false);
    expect(testBookletDue(where)).toBe(true);
    // Without a start sheet, the same history leaves topics 1 to 11 in the queue.
    expect(testBookletDue(position({ childId: "child-1" }, issued, [], issued.map((s) => mark(s, "mastered")), LEVEL))).toBe(false);
  });

  it("plans an ending repeat-plus-practice book at higher paces (> MAX_SHEETS schedule) when an earlier sheet fails", () => {
    const book1 = book("book-1", 1, T20);
    const results = book1.map((s) => mark(s, s.sheetId === T20[2] ? "repeat" : "mastered"));
    const where = placed(position({ childId: "child-1", startSheetId: T20[0] }, book1, [], results, LEVEL));
    // 13 pages/day over 10 days wants 65 sheets (> MAX_SHEETS=58), so schedulePace uses planEndingBook first.
    const ending = planEndingBook(where, 13, 10, LEVEL);
    expect(ending && ending.ok).toBe(true);
    if (!ending || !ending.ok) throw new Error("expected an ending book");
    expect(ending.sheets).toEqual([
      { sheetId: T20[2], attempt: 2, reason: "repeat" },
      { sheetId: T20[9], attempt: 2, reason: "practice" },
    ]);
  });
});
