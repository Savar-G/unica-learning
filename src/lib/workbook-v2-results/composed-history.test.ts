import { describe, expect, it } from "vitest";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { sourceHistory } from "./composed-history";
import { childHistory, childPosition } from "./progress";
import { memoryBookStore } from "./memory-store";
import type { BookItemRow, BookRow, ChildMark, IssuedSheetRow } from "./types";

describe("next book after a composed first book", () => {
  const first = "first-synthetic-sheet";
  const second = "next-synthetic-sheet";
  const faceBody = {
    instruction: "Multiply.",
    template: "columns-2x4",
    rows: [{ id: "multiply", shape: "mul.column", items: 1, limits: {
      digits: { min: 2, max: 2 }, a: { min: 10, max: 49 }, b: { min: 2, max: 4 },
      carries: { min: 0, max: 1 }, carryIntoTens: { min: 0, max: 8 }, carryIntoHundreds: { min: 0, max: 0 },
      carryIntoThousands: { min: 0, max: 0 }, product: { min: 20, max: 196 }, zeroInProduct: "allowed", wholeTens: "allowed",
    } }],
  };
  const frozen = {
    format: 1, id: "synthetic-history", level: { id: "synthetic-level", name: "3" },
    topics: [{ id: "multiply", code: "3-1", title: "Multiplication", sheets: [first, second] }],
    sheets: [first, second].map((id, i) => ({ id, firstPage: 2 * i + 1, front: faceBody,
      back: { ...faceBody, rows: [{ ...faceBody.rows[0], id: "multiply-back" }] } })),
  };
  const checked = validateSnapshot(frozen);
  if (!checked.ok) throw new Error(checked.problems.join("\n"));

  const book: BookRow = {
    workbookId: "synthetic-book", parentId: "test-parent", number: 1, levels: [3], printedRevision: "test-revision",
    publication: { snapshotId: "composed-snapshot", snapshotHash: "synthetic-hash", inputHash: "synthetic-input", inputPath: "synthetic-path" },
  };
  const face = (sheetId: string, faceId: string) => ({ sheetId, faceId, questions: [{}] });
  const pairs = [
    { front: face(first, "front"), back: face(first, "extra-one") },
    { front: face(first, "back"), back: face(second, "front") },
    { front: face(second, "back"), back: face(second, "extra-one") },
    { front: face(second, "extra-two"), back: face(second, "extra-three") },
  ].map((pair, i) => ({ ...pair, id: `composed-${String(i + 1).repeat(24)}` }));
  const physical: IssuedSheetRow[] = pairs.map((pair, i) => ({
    workbookId: book.workbookId, sheetId: pair.id, attempt: 1, frontPage: 2 * i + 1, backPage: 2 * i + 2, reason: "new",
  }));
  const allocation = { snapshotId: book.publication!.snapshotId, snapshotHash: book.publication!.snapshotHash,
    approval: { composition: { snapshotHash: book.publication!.snapshotHash, pairs } } };
  const items: BookItemRow[] = pairs.flatMap(pair => (["front", "back"] as const).map(side => ({
    workbookId: book.workbookId, printedRevision: book.printedRevision!, itemId: `${pair.id}/1/${side}/1`,
    pageId: `page-${pair.id}-${side}`, sheetId: pair.id, attempt: 1, shape: "fact.mul",
  })));
  const marks: ChildMark[] = items.map((item, i) => ({
    workbookId: item.workbookId, printedRevision: item.printedRevision, itemId: item.itemId, pageId: item.pageId,
    firstTry: i === 0 || i === 2 ? "right" : "wrong",
  }));

  it("uses each source face's marks when its two regular faces span physical pairs", async () => {
    const store = {
      ...memoryBookStore(),
      books: async () => [book],
      issuedSheets: async () => physical,
      receipts: async () => items.map((_, i) => ({ workbookId: book.workbookId, pageNumber: i + 1 })),
      sheetResults: async () => [],
      composedHistory: async () => sourceHistory(book, physical, allocation, items, marks),
    };
    const result = await childPosition(store, "synthetic-child", checked.snapshot, first);
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.done).toContain(first);
    expect((await childHistory(store, "synthetic-child", checked.snapshot)).bookCoverage.get(book.workbookId))
      .toEqual({ issuedPages: 4, scannedPages: 4 });
    expect(result.queue).not.toContainEqual(expect.objectContaining({ sheetId: first }));
    expect(result.queue[0]).toEqual({ sheetId: second, reason: "repeat", attempt: 2 });
  });

  it("gives supplemental scans no progress or scan coverage", async () => {
    const supplementalPages = [2, 6, 7, 8];
    const store = {
      ...memoryBookStore(),
      books: async () => [book],
      issuedSheets: async () => physical,
      receipts: async () => supplementalPages.map(pageNumber => ({ workbookId: book.workbookId, pageNumber })),
      composedHistory: async () => sourceHistory(book, physical, allocation, items,
        supplementalPages.map(n => ({ ...marks[n - 1], firstTry: "right" as const }))),
    };
    const child = "synthetic-child";
    const history = await childHistory(store, child, checked.snapshot);
    expect(history.bookCoverage.get(book.workbookId)).toEqual({ issuedPages: 4, scannedPages: 0 });
    expect(history.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ sheetId: first, itemsScored: 0, result: "unknown" }),
      expect.objectContaining({ sheetId: second, itemsScored: 0, result: "unknown" }),
    ]));
  });

  it("refuses incomplete source data and never imports a mark from another revision", () => {
    expect(() => sourceHistory(book, physical, allocation, items.slice(1), marks)).toThrow("printed items are incomplete");
    const changed = marks.map(mark => ({ ...mark, printedRevision: "another-revision" }));
    expect(sourceHistory(book, physical, allocation, items, changed).results.map(result => result.result)).toEqual(["unknown", "unknown"]);
  });
});
