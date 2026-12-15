import { isId } from "@/lib/workbook-v2/bank/fields";
import { sheetResults } from "@/lib/workbook-v2/results/sheet-results";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import { matchesPrintedItem } from "./marks";
import { bookLevelNames, masteryConfigFor } from "./rebuild";
import type { BookItemRow, BookRow, ChildMark, ComposedHistory, IssuedSheetRow } from "./types";

export const isComposedSheet = (id: string): boolean => /^composed-[0-9a-f]{24}$/.test(id);
const SIDES = ["front", "back"] as const;

/** Score the original source sheets from the marks on their regular faces. Issued IDs still identify immutable print. */
export function sourceHistory(
  book: BookRow, physical: readonly IssuedSheetRow[], allocation: unknown,
  items: readonly BookItemRow[], marks: readonly ChildMark[],
): ComposedHistory {
  const { publication, printedRevision } = book;
  const config = masteryConfigFor(bookLevelNames(book));
  const bad = (detail: string): never => { throw new Error(`composed book history: ${detail}`); };
  if (!publication || !printedRevision || book.number !== 1 || !config) return bad("missing print or level identity");
  if (!isRecord(allocation) || allocation.snapshotId !== publication.snapshotId || allocation.snapshotHash !== publication.snapshotHash ||
    !isRecord(allocation.approval) || !isRecord(allocation.approval.composition)) return bad("missing saved composition");
  const { pairs, snapshotHash } = allocation.approval.composition;
  if (snapshotHash !== publication.snapshotHash || !Array.isArray(pairs) || pairs.length !== physical.length) return bad("saved physical pairs differ");
  const physicalById = new Map(physical.map(row => [row.sheetId, row]));
  const sources = new Map<string, { front?: number; back?: number }>();
  const sourceOf = new Map<string, { sheetId: string; count: number; regular: boolean }>();
  for (const [index, pair] of pairs.entries()) {
    if (!isRecord(pair) || typeof pair.id !== "string" || !isComposedSheet(pair.id)) return bad("invalid composed pair");
    const row = physicalById.get(pair.id);
    if (!row || row.attempt !== 1 || row.workbookId !== book.workbookId || row.frontPage !== 2 * index + 1 || row.backPage !== 2 * index + 2) {
      return bad("issued pair disagrees with the saved order");
    }
    for (const side of SIDES) {
      const face = pair[side];
      if (!isRecord(face) || !isId(face.sheetId) || !isId(face.faceId) || !Array.isArray(face.questions) || face.questions.length === 0) {
        return bad("invalid source face");
      }
      const logical = sources.get(face.sheetId) ?? {};
      sources.set(face.sheetId, logical);
      const page = side === "front" ? row.frontPage : row.backPage;
      const { faceId } = face;
      const regular = faceId === "front" || faceId === "back";
      if (regular) {
        if (logical[faceId] !== undefined) return bad("regular source face appears twice");
        logical[faceId] = page;
      }
      sourceOf.set(`${pair.id}/${side}`, { sheetId: face.sheetId, count: face.questions.length, regular });
    }
  }
  const issued: IssuedSheetRow[] = [...sources].map(([sheetId, pages]) => {
    if (pages.front === undefined || pages.back === undefined) return bad("source sheet has no regular pair");
    return { workbookId: book.workbookId, sheetId, attempt: 1, frontPage: pages.front, backPage: pages.back, reason: "new" };
  });
  const observedCounts = new Map<string, number>();
  const itemById = new Map(items.map(item => [item.itemId, item]));
  const sourceItems = items.flatMap(item => {
    const [id, attempt, side, number, ...extra] = item.itemId.split("/");
    const key = `${id}/${side}`;
    const source = sourceOf.get(key);
    if (item.workbookId !== book.workbookId || item.printedRevision !== printedRevision || item.sheetId !== id ||
      item.attempt !== 1 || attempt !== "1" || extra.length || !number || !/^[1-9]\d*$/.test(number) || !source || Number(number) > source.count) {
      return bad("printed item has no exact source face");
    }
    observedCounts.set(key, (observedCounts.get(key) ?? 0) + 1);
    return source.regular ? [{ id: item.itemId, sheetId: source.sheetId, attempt: 1 }] : [];
  });
  if (itemById.size !== items.length || [...sourceOf].some(([key, source]) => observedCounts.get(key) !== source.count)) {
    return bad("printed items are incomplete");
  }
  const regularItems = new Set(sourceItems.map(item => item.id));
  const firstTries = marks.flatMap(mark => {
    const item = itemById.get(mark.itemId);
    return item && regularItems.has(mark.itemId) && matchesPrintedItem(mark, item) ? [{ itemId: item.itemId, firstTry: mark.firstTry }] : [];
  });
  const scored = sheetResults(firstTries, sourceItems, config);
  if (!scored.ok) return bad(scored.problems.join(" "));
  return {
    issued,
    results: scored.sheets.map(result => ({
      sheetId: result.sheetId, attempt: result.attempt, workbookId: book.workbookId, printedRevision,
      itemsTotal: result.total, itemsScored: result.itemsScored, mistakes: result.mistakes, result: result.result,
    })),
  };
}
