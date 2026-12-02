import { NUDGE_AFTER_FAILS, type QueueReason } from "@/lib/workbook-v2/assemble/position";
import type { SheetResultKind } from "@/lib/workbook-v2/results/sheet-results";
import { firstIssuedAttempts, issuedReason, sheetAttemptKey } from "./issuance";
import { matchesPrintedItem } from "./marks";
import type { BookStore, ChildMark, MarkSource } from "./types";

interface StruggleThresholds { readonly sheetRepeats: number; readonly itemWrongAnswers: number }
export interface StruggleLevel { number: number; sheetIds: ReadonlySet<string>; thresholds: StruggleThresholds }

const DEFAULT_STRUGGLE_THRESHOLDS: StruggleThresholds = { sheetRepeats: 2, itemWrongAnswers: 3 };

export function readStruggleThresholds(raw: unknown): StruggleThresholds {
  if (raw === undefined) return DEFAULT_STRUGGLE_THRESHOLDS;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("struggle config must be an object");
  const threshold = (key: keyof StruggleThresholds) => {
    if (!Object.hasOwn(raw, key)) return DEFAULT_STRUGGLE_THRESHOLDS[key];
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new Error(`struggle config ${key} must be a positive whole number`);
    return value;
  };
  return { sheetRepeats: threshold("sheetRepeats"), itemWrongAnswers: threshold("itemWrongAnswers") };
}

interface StruggleAttempt { workbookId: string; attempt: number; reason: QueueReason; result: SheetResultKind | null }

export interface StruggleList {
  sheets: { sheetId: string; repeatCount: number; attempts: StruggleAttempt[] }[];
  items: { shape: string; wrongCount: number }[];
  sheetsFailedAtLeastThreeTimes: number;
}

const printedItemKey = ({ workbookId, printedRevision, pageId, itemId }: Pick<ChildMark, "workbookId" | "printedRevision" | "pageId" | "itemId">) =>
  JSON.stringify([workbookId, printedRevision, pageId, itemId]);

/** Compute the review from the saved sheet results and effective first tries. Read errors propagate to the caller. */
export async function childStruggleList(books: BookStore, marks: MarkSource, childId: string, level: StruggleLevel): Promise<StruggleList> {
  const history = await books.books(childId);
  const own = history.filter((book) => book.levels.length === 1 && book.levels[0] === level.number);
  const revisionOf = new Map(own.map((book) => [book.workbookId, book.printedRevision]));
  const output: StruggleList = { sheets: [], items: [], sheetsFailedAtLeastThreeTimes: 0 };
  if (!own.length) return output;

  const historyIds = new Set(history.map((book) => book.workbookId));
  const issued = firstIssuedAttempts((await books.issuedSheets(childId)).filter((row) => historyIds.has(row.workbookId)), history)
    .filter((row) => revisionOf.has(row.workbookId) && level.sheetIds.has(row.sheetId));
  if (!issued.length) return output;
  const byAttempt = new Map(issued.map((row) => [sheetAttemptKey(row), row.workbookId]));
  const parentId = own[0].parentId;
  if (own.some((book) => book.parentId !== parentId)) throw new Error("struggle list: conflicting parents");
  const marksVersion = await marks.version(parentId, childId);
  const [results, items, effective] = await Promise.all([books.sheetResults(childId), books.bookItems(childId), marks.marks(parentId, childId)]);
  if (await marks.version(parentId, childId) !== marksVersion) throw new Error("struggle list: marks changed during read");

  const belongs = (row: { workbookId: string; printedRevision: string; sheetId: string; attempt: number }) =>
    revisionOf.get(row.workbookId) === row.printedRevision && byAttempt.get(sheetAttemptKey(row)) === row.workbookId;
  const resultOf = new Map(results.filter(belongs).map((row) => [sheetAttemptKey(row), row]));
  if ([...resultOf.values()].some((row) => row.marksVersion !== marksVersion)) throw new Error("struggle list: sheet results are pending");

  const byItem = new Map(items.filter(belongs).map((item) => [printedItemKey(item), item]));
  const wrongCounts = new Map<string, number>();
  for (const mark of effective) {
    const key = printedItemKey(mark);
    const item = byItem.get(key);
    if (!item || !matchesPrintedItem(mark, item)) continue;
    if (!resultOf.has(sheetAttemptKey(item))) throw new Error("struggle list: sheet results are pending");
    byItem.delete(key);
    if (mark.firstTry === "wrong" || mark.firstTry === "blank") wrongCounts.set(item.shape, (wrongCounts.get(item.shape) ?? 0) + 1);
  }

  const attemptsBySheet = new Map<string, StruggleAttempt[]>();
  for (const row of issued) {
    const result = resultOf.get(sheetAttemptKey(row))?.result ?? null;
    const previous = resultOf.get(sheetAttemptKey({ ...row, attempt: row.attempt - 1 }))?.result;
    const attempt = { workbookId: row.workbookId, attempt: row.attempt, reason: issuedReason(row, previous), result };
    const attempts = attemptsBySheet.get(row.sheetId);
    if (attempts) attempts.push(attempt);
    else attemptsBySheet.set(row.sheetId, [attempt]);
  }
  for (const [sheetId, attempts] of attemptsBySheet) {
    if (attempts.filter((row) => row.result === "repeat").length >= NUDGE_AFTER_FAILS) output.sheetsFailedAtLeastThreeTimes++;
    const repeatCount = attempts.filter((row) => row.reason === "repeat").length;
    if (repeatCount >= level.thresholds.sheetRepeats) output.sheets.push({ sheetId, repeatCount, attempts: attempts.sort((a, b) => a.attempt - b.attempt) });
  }
  output.sheets.sort((a, b) => a.sheetId.localeCompare(b.sheetId));
  output.items = [...wrongCounts].filter(([, count]) => count >= level.thresholds.itemWrongAnswers)
    .map(([shape, wrongCount]) => ({ shape, wrongCount })).sort((a, b) => a.shape.localeCompare(b.shape));
  return output;
}
