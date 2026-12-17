import { describe, expect, it } from "vitest";
import type { SnapshotSheet } from "../bank/snapshot";
import type { BookHistory } from "../build/book-history";
import { planBook } from "../build/build-book";
import { sheetItems } from "../build/items";
import { historyFromBooks } from "../assemble/plan-book";
import type { BookItem } from "../contract";
import { TEMPLATES } from "../layout/templates";
import { collectTerms } from "../shapes/collect-terms";
import { SHAPES } from "../shapes";
import { inventedLevelFive, inventedNewRulesLevelFive } from "../testing/invented-level-five";
import type { BookCheckData } from "./book-input";
import { printedExerciseKeys, WORKBOOK_CONTENT_RULES } from "./content-rules";
import { rowMembership } from "./membership";
import { repeatFindings } from "./repeat-rule";

// A repeated question is wrong only when its row had another one to ask. In a book on the content rules of new books, that
// leaves out the questions that those rules forbid on the sheet and the exercises that the book prints elsewhere.
const childId = "sample-child";
const side = { instruction: "Work.", template: TEMPLATES.get("book-guided-fractions")! };

function sheetOf(id: string, shape: SnapshotSheet["front"]["rows"][number]["shape"], limits: unknown, items: number): SnapshotSheet {
  return {
    id, topic: { id: "terms", code: "7-13", title: "Practice" }, firstPage: 1,
    front: { ...side, rows: [{ id: "row", shape, limits, items }] }, back: { ...side, rows: [] },
  };
}
const terms = (id: string, ...expressions: string[]) => sheetOf(id, collectTerms, { expressions }, 1);
const rewrites = (items: number, bottom: number, target: number) =>
  sheetOf("practice", SHAPES.get("frac.rewrite")!, { bottom: { min: bottom, max: bottom }, target: { min: target, max: target }, mode: "one" }, items);

/** The items of a sheet that prints exactly these questions, however well a book chose them. */
const printed = (sheet: SnapshotSheet, questions: readonly unknown[]): BookItem[] => {
  const [row] = sheet.front.rows;
  return sheetItems({ ...sheet, front: { ...sheet.front, rows: [{ ...row, shape: { ...row.shape, list: undefined, orderedRuns: () => [[...questions]] } }] } }, childId, 1);
};
const seenBefore = (...items: BookItem[]): BookHistory => ({
  childId, selection: 2, latestIssuedBook: 1, books: [], lastAttempts: [], seenPhrasings: [],
  exposures: historyFromBooks([{ record: { bookId: "book-1" }, items }]).books[0].items.map(item => ({ ...item, rank: 1 })),
});
const found = (sheets: SnapshotSheet[], items: BookItem[], history: BookHistory, more: Partial<BookCheckData> = {}) =>
  repeatFindings({ sheets: sheets.map(sheet => ({ sheet, attempt: 1, startsDay: true })), items, history, ...more },
    item => ({ sheet: item.sheetId, page: 1, slot: `slot-${item.number}` }), rowMembership()).map(({ rule, sheet }) => [rule, sheet]);
const NEW = { contentRules: WORKBOOK_CONTENT_RULES } as const;

describe("the repeat check of a book on the content rules of new books", () => {
  const seen = { expression: "b + b" };

  it("fails a book that skips an unseen question its row may ask", () => {
    const sheet = terms("practice", "a + a", "b + b"), items = printed(sheet, [seen]);
    expect(found([sheet], items, seenBefore(...items), NEW)).toEqual([["unseen-first", "practice"]]);
    expect(found([sheet], items, seenBefore(...items))).toEqual([["unseen-first", "practice"]]);
  });

  it("passes a book that skips only questions its rules forbid, and the old rules still fail it", () => {
    const sheet = terms("practice", "2/4 + a", "b + b"), items = printed(sheet, [seen]);
    expect(found([sheet], items, seenBefore(...items), NEW)).toEqual([]);
    expect(found([sheet], items, seenBefore(...items))).toEqual([["unseen-first", "practice"]]);
  });

  it("passes a book that prints the only unseen question on another sheet", () => {
    const sheet = terms("practice", "a + a", "b + b"), other = terms("other", "a + a");
    const again = printed(sheet, [seen]), items = [...printed(other, [{ expression: "a + a" }]), ...again];
    expect(found([other, sheet], items, seenBefore(...again), NEW)).toEqual([]);
  });

  it("passes a book whose only unseen question was kept for another row", () => {
    const sheet = terms("practice", "a + a", "b + b"), items = printed(sheet, [seen]);
    const [unseen] = printed(sheet, [{ expression: "a + a" }]);
    const keys = new Set(printedExerciseKeys(unseen.face, unseen.shape, unseen.question));
    expect(found([sheet], items, seenBefore(...items), { ...NEW, held: { sheetId: "short", attempt: 1, side: "back", rowId: "row", keys } })).toEqual([]);
  });

  it("compares each fraction rewrite with those its row may ask", () => {
    const rewrite = (top: number, bottom: number, target: number) => ({ operands: [{ top, bottom }], target });
    const usable = rewrites(1, 4, 8), one = printed(usable, [rewrite(1, 4, 8)]);
    expect(found([usable], one, seenBefore(...one), NEW)).toEqual([["unseen-first", "practice"]]);
    // The one unseen question is 2/4 = □/8, which does not start in simplest form.
    const both = rewrites(2, 4, 8), all = printed(both, [rewrite(1, 4, 8), rewrite(3, 4, 8)]);
    expect(found([both], all, seenBefore(...all), NEW)).toEqual([]);
    expect(found([both], all, seenBefore(...all)).length).toBeGreaterThan(0);
  });

  it("follows the rules the book was planned on, not its level", () => {
    const plan = (snapshot: ReturnType<typeof inventedLevelFive>) => {
      const result = planBook({ snapshot, book: {
        bookId: "book", childId, pageLayout: "level-5-compact",
        sheets: [{ sheetId: snapshot.sheets[1].id, attempt: 1, qr: { front: "front", back: "back" } }],
      } });
      if (!result.ok) throw new Error(result.problems.join("\n"));
      return result.source;
    };
    expect(plan(inventedNewRulesLevelFive()).contentRules).toBe(WORKBOOK_CONTENT_RULES);
    expect(plan(inventedLevelFive())).not.toHaveProperty("contentRules");
  });
});
