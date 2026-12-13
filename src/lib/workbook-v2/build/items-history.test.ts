import { expect, it } from "vitest";
import { historyFromBooks } from "../assemble/plan-book";
import type { SnapshotRow, SnapshotSheet } from "../bank/snapshot";
import { printedExerciseKeys } from "../checks/content-rules";
import { rowMembership } from "../checks/membership";
import { repeatFindings } from "../checks/repeat-rule";
import { TEMPLATES } from "../layout/templates";
import { collectTerms } from "../shapes/collect-terms";
import { bookExposure } from "./book-history";
import { sheetItems } from "./items";

it("avoids prior printed exercises on a child-scoped second selection and refuses a seeded reuse", () => {
  const expressions = ["a + a", "a + a + a", "b + b", "b + b + b"];
  const runs = [expressions.slice(0, 2), expressions.slice(2)].map(run => run.map(expression => ({ expression })));
  const shape: SnapshotRow["shape"] = { ...collectTerms, list: undefined, orderedRuns: () => runs };
  const row = { id: "collect", shape, limits: { expressions }, items: 2 };
  const side = { instruction: "Collect terms.", template: TEMPLATES.get("book-guided-fractions")! };
  const sheet: SnapshotSheet = {
    id: "collect-sheet", topic: { id: "terms", code: "7-13", title: "Collect terms" }, firstPage: 1,
    front: { ...side, rows: [row] }, back: { ...side, rows: [] },
  };
  const childId = "sample-child";
  const emptyHistory = { childId, selection: 2 as const, books: [], lastAttempts: [], seenPhrasings: [] };
  const preferred = sheetItems(sheet, childId, 2, bookExposure(emptyHistory).forSheet(sheet.id, 2), undefined, new Set());
  // The earlier release offered just the run the second selection would prefer without any history.
  const earlier = { ...sheet, front: { ...sheet.front, rows: [{ ...row,
    shape: { ...shape, orderedRuns: () => [preferred.map(item => item.question)] },
  }] } };
  const first = sheetItems(earlier, childId, 1, null, undefined, new Set());
  const saved = historyFromBooks([{ record: { bookId: "book-1" }, items: first }]);
  const history = { ...saved, childId, selection: 2 as const, latestIssuedBook: 1, books: [],
    exposures: saved.books[0].items.map(item => ({ ...item, rank: 1 })) };
  const second = sheetItems(sheet, childId, 2, bookExposure(history).forSheet(sheet.id, 2), undefined, new Set());
  const keys = (items: typeof first) => items.flatMap(item => printedExerciseKeys(item.face, item.shape, item.question));
  expect(keys(second)).toHaveLength(2);
  expect(keys(second).filter(key => keys(first).includes(key))).toEqual([]);

  const seeded = first.map(item => ({ ...item, id: `${sheet.id}/2/${item.side}/${item.number}` }));
  const findings = (items: typeof first) => repeatFindings({ sheets: [{ sheet, attempt: 2, startsDay: true }], items, history },
    item => ({ sheet: item.sheetId, page: 1, slot: `slot-${item.number}` }), rowMembership());
  expect(findings(second)).toEqual([]);
  expect(findings(seeded)).toContainEqual(expect.objectContaining({ rule: "unseen-first" }));
});
