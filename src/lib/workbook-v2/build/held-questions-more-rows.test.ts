import { describe, expect, it, vi } from "vitest";
import { printedExerciseKeys } from "../checks/content-rules";
import { inventedLevelFive, inventedNewRulesLevelFive } from "../testing/invented-level-five";
import { planBook, type BookPlan } from "./build-book";
import * as held from "./held-questions";

vi.mock("./held-questions", async original => {
  const real = await original<typeof held>();
  return { ...real, heldQuestions: vi.fn(real.heldQuestions) };
});
const asked = vi.mocked(held.heldQuestions);

const ITEMS = 8;

/**
 * Groups of two sheets of one topic. The whole number of a group is its own, so no group takes a question of another. The
 * first three sides of a group share 32 sums over 24, and its last side may ask only the 16 of them in sixths and eighths.
 * With `tooMany`, one more sheet asks the last group for 16 sums. Its six sides then want 48, so no plan can make that book.
 */
function level(groups: number, { tooMany = false, make = inventedNewRulesLevelFive as () => ReturnType<typeof inventedLevelFive> } = {}) {
  const snapshot = make(), sheetIds = Array.from({ length: 2 * groups + (tooMany ? 1 : 0) }, (_, i) => `invented-6-${i + 1}`);
  sheetIds.forEach((id, i) => {
    const group = Math.min(Math.floor(i / 2), groups - 1) + 1;
    for (const side of ["front", "back"] as const) {
      const sheet = snapshot.sheets.find(one => one.id === id)!, [row] = sheet[side].rows;
      const last = i === 2 * group - 1 && side === "back";
      sheet[side].rows = [{ ...row, id: `${side}-1`, items: ITEMS, limits: { ...row.limits,
        common: { min: 24, max: 24 }, whole: { min: group, max: group }, bottom: { min: last ? 6 : 3, max: 8 } } }];
    }
  });
  return { snapshot, sheetIds };
}

function plan(child: number, { snapshot, sheetIds }: ReturnType<typeof level>) {
  asked.mockClear();
  const { contentRules } = snapshot.level as { contentRules?: string };
  return planBook({ snapshot, book: { bookId: "book", childId: `child-${child}`, pageLayout: "level-5-compact", ...(contentRules && { contentRules }),
    sheets: sheetIds.map((sheetId, i) => ({ sheetId, attempt: 1, qr: { front: `front-${i}`, back: `back-${i}` } })) } });
}
const keptRows = () => asked.mock.results.flatMap(({ value }) => value ? [(value as held.HeldQuestions).sheetId] : []);
const printedKeys = (book: BookPlan) => book.items.flatMap(item => printedExerciseKeys(item.face, item.shape, item.question));

/** The first child whose book is made after this many rows ran out. */
function bookAfter(shortRows: number, groups: number): { child: number; book: BookPlan } {
  for (let child = 0; child < 60; child++) {
    const book = plan(child, level(groups));
    if (book.ok && keptRows().length === shortRows) return { child, book };
  }
  throw new Error(`no child of 60 has a book after ${shortRows} short rows`);
}

describe("a book in which more than one row runs out", () => {
  it.each([[2, 2], [3, 3], [4, 4]])("is made when %i rows run out one after another", (shortRows, groups) => {
    const { child, book } = bookAfter(shortRows, groups);
    const kept = asked.mock.results.map(({ value }) => value as held.HeldQuestions);
    // Each row is helped once, and no question is kept for two of them.
    expect(new Set(keptRows()).size).toBe(shortRows);
    expect(new Set(kept.flatMap(({ keys }) => [...keys])).size).toBe(kept.reduce((sum, { keys }) => sum + keys.size, 0));
    // Every row is full, no exercise is printed twice, and only its own row prints a kept question.
    const { sheetIds } = level(groups);
    expect(book.items).toHaveLength(2 * ITEMS * sheetIds.length);
    expect(new Set(printedKeys(book)).size).toBe(printedKeys(book).length);
    for (const { keys, ...row } of kept) for (const item of book.items) {
      if (printedExerciseKeys(item.face, item.shape, item.question).some(key => keys.has(key))) expect(item).toMatchObject({ sheetId: row.sheetId, side: row.side, rowId: row.rowId });
    }
    const again = plan(child, level(groups));
    expect(again).toMatchObject({ ok: true, inputHash: book.inputHash, items: book.items, pages: book.pages });
  }, 120_000);

  it("takes questions from the front of the same sheet when there is no earlier sheet", () => {
    // The back may ask only eight sums, and the front takes some of them although it has 24 others.
    const { snapshot } = level(1), id = "invented-6-1", { back } = snapshot.sheets.find(sheet => sheet.id === id)!;
    back.rows = [{ ...back.rows[0], limits: { ...back.rows[0].limits, bottom: { min: 6, max: 8 }, regroup: "below" } }];
    const books = Array.from({ length: 12 }, (_, child) => {
      const book = plan(child, { snapshot, sheetIds: [id] });
      return { book, helped: asked.mock.results.map(({ value }) => (value as held.HeldQuestions | null)?.side) };
    });
    for (const { book, helped } of books) {
      if (!book.ok) throw new Error(book.problems.join("\n"));
      expect(book.items).toHaveLength(2 * ITEMS);
      expect(helped).toEqual(helped.length ? ["back"] : []);
    }
    expect(books.some(({ helped }) => helped.length > 0)).toBe(true);
  }, 60_000);

  it("helps the front of a sheet that runs out because its sums are now kept for the back", () => {
    // Both sides of the second sheet may ask only the 16 sums in sixths and eighths, and the first sheet uses some of them.
    const { snapshot, sheetIds } = level(1), { front, back } = snapshot.sheets.find(({ id }) => id === sheetIds[1])!;
    front.rows = [{ ...front.rows[0], limits: { ...back.rows[0].limits } }];
    const helped = Array.from({ length: 30 }, (_, child) => {
      const book = plan(child, { snapshot, sheetIds });
      if (book.ok) expect(new Set(printedKeys(book)).size).toBe(4 * ITEMS);
      return `${asked.mock.results.map(({ value }) => (value as held.HeldQuestions | null)?.side ?? "none").join(" ")} ${book.ok}`;
    });
    expect(helped).toContain("back front true");
  }, 60_000);

  it("stops with the reason of every plan when the book cannot be made", () => {
    const tooFew = level(2, { tooMany: true });
    const results = Array.from({ length: 12 }, (_, child) => {
      const result = plan(child, tooFew);
      return { result, kept: keptRows().length };
    });
    for (const { result, kept } of results) {
      // No questions and no pages come with a refusal, so no short book can be printed from it.
      expect(Object.keys(result).sort()).toEqual(["ok", "problems"]);
      if (result.ok) throw new Error("a book with a row that cannot be filled was planned");
      expect(result.problems).toHaveLength(kept + 1);
      // A row of sums that was helped has its questions, so it never runs out again.
      expect(new Set(result.problems.map(problem => problem.slice(problem.indexOf("Sheet ")))).size).toBe(result.problems.length);
      for (const problem of result.problems) expect(problem).toMatch(/Sheet "invented-6-\d": row "(front|back)-1": no eligible question in the indexed row\.$/);
      result.problems.slice(1).forEach((problem, i) => expect(problem).toMatch(i ? /^The (third|fourth|fifth) plan, with questions kept for those rows, also stopped: / : /^The second plan, with questions kept for that row, also stopped: /));
    }
    expect(results.some(({ kept }) => kept > 0)).toBe(true);
  }, 120_000);

  it("refuses a book that still runs out after the fifth plan", () => {
    // The stand-in names a new row each time, and the book keeps failing.
    const tooFew = level(1, { tooMany: true });
    const real = asked.getMockImplementation()!;
    let row = 0;
    asked.mockImplementation((_short, sheet, attempt) => ({ sheetId: sheet.id, attempt, side: "front", rowId: `other-${++row}`, keys: new Set(), questions: new Set() }));
    const result = plan(0, tooFew);
    const calls = asked.mock.calls.length;
    asked.mockImplementation(real);
    expect(Object.keys(result).sort()).toEqual(["ok", "problems"]);
    if (result.ok) throw new Error("a book with a row that cannot be filled was planned");
    expect(calls).toBe(5);
    expect(result.problems).toHaveLength(5);
    expect(result.problems[4]).toMatch(/^The fifth plan, with questions kept for those rows, also stopped: Sheet "invented-6-\d": row "(front|back)-1": no eligible question in the indexed row\.$/);
  });

  it("keeps questions for a row of rewrites that runs out", () => {
    // Both sheets ask for 12 rewrites. The second may ask only 14 of those that the first can use, and the first uses some of them.
    const { snapshot } = level(1), sheetIds = ["invented-4-2", "invented-4-3"];
    const [earlier, later] = sheetIds.map(id => snapshot.sheets.find(sheet => sheet.id === id)!), [row] = earlier.front.rows;
    const limits = (bottom: number, target: number) => ({ bottom: { min: 2, max: bottom }, target: { min: 4, max: target }, mode: "one" });
    later.front = { ...structuredClone(earlier.front), rows: [{ ...row, limits: limits(5, 10) }] };
    earlier.front.rows = [{ ...row, limits: limits(6, 15) }];
    for (const child of [0, 1, 2]) {
      const book = plan(child, { snapshot, sheetIds });
      if (!book.ok) throw new Error(book.problems.join("\n"));
      expect(asked.mock.calls.map(([short]) => (short as Error).message)).toEqual([`row "${row.id}" has no distinct rewrite`]);
      expect(asked.mock.results[0].value).toMatchObject({ sheetId: sheetIds[1], side: "front", rowId: row.id });
      for (const sheetId of sheetIds) expect(book.items.filter(item => item.sheetId === sheetId && item.side === "front")).toHaveLength(12);
      expect(new Set(printedKeys(book)).size).toBe(printedKeys(book).length);
    }
  }, 60_000);

  it("never plans a book on the old rules again", () => {
    for (let child = 0; child < 12; child++) {
      plan(child, level(2, { make: inventedLevelFive, tooMany: true }));
      expect(asked).not.toHaveBeenCalled();
    }
  }, 120_000);
});

describe("a helped row whose questions print more than one exercise", () => {
  const row = { sheetId: "sheet", attempt: 1, side: "back" as const, rowId: "row" };
  const kept: held.HeldQuestions = { ...row, keys: new Set(["a", "b", "c", "d"]), questions: new Set(["a\nb", "c\nd"]) };
  const leftOut = (one: held.HeldQuestions, rowId: string, ...keys: string[]) => held.isHeldFrom([one], { id: "sheet", attempt: 1 }, "back", rowId, keys);

  it("may ask any question at first, and only its own kept ones after it runs out again", () => {
    expect([leftOut(kept, "row", "a", "c"), leftOut(kept, "row", "a", "e"), leftOut(kept, "row", "a", "b")]).toEqual([false, false, false]);
    const snapshotRow = { id: "row", items: 2 } as never;
    const short = new held.ShortRow("ran out", "back", snapshotRow, [], []);
    const again = held.heldQuestions(short, { id: "sheet" } as never, 1, [], new Set(), [kept])!;
    expect(again).toEqual({ ...kept, only: true });
    expect([leftOut(again, "row", "a", "c"), leftOut(again, "row", "a", "e"), leftOut(again, "row", "a", "b")]).toEqual([true, true, false]);
    expect(leftOut(again, "other", "a", "e")).toBe(true);
    // A second time there is nothing more to do, so the book is refused.
    expect(held.heldQuestions(short, { id: "sheet" } as never, 1, [], new Set(), [again])).toBeNull();
  });
});
