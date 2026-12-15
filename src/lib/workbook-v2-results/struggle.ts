import { NUDGE_AFTER_FAILS, type QueueReason } from "@/lib/workbook-v2/assemble/position";
import type { SheetResultKind } from "@/lib/workbook-v2/results/sheet-results";
import { firstIssuedAttempts, sheetAttemptKey } from "./issuance";
import { matchesPrintedItem } from "./marks";
import type { BookRow, BookStore, ChildMark, IssuedSheetRow, MarkSource } from "./types";

interface StruggleThresholds { readonly sheetRepeats: number; readonly itemWrongAnswers: number }
export interface StruggleLevel { id: string; thresholds: StruggleThresholds }

export interface StruggleStore extends Pick<BookStore, "books" | "issuedSheets" | "bookItems" | "sheetResults"> {
  parentId(childId: string): Promise<string | null>;
  completedResultsRevision(parentId: string, childId: string): Promise<number | null>;
  hasSheetResults(parentId: string, childId: string): Promise<boolean>;
  printedLevelIds(childId: string, books: readonly BookRow[]): Promise<ReadonlyMap<string, string>>;
  legacyReasons(childId: string, books: readonly BookRow[], issued: readonly IssuedSheetRow[]): Promise<ReadonlyMap<string, QueueReason>>;
}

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

interface StruggleAttempt { workbookId: string; attempt: number; reason: QueueReason | "unknown"; result: SheetResultKind | null }

export interface StruggleList {
  sheets: { sheetId: string; repeatCount: number; attempts: StruggleAttempt[] }[];
  items: { shape: string; wrongCount: number }[];
  sheetsFailedAtLeastThreeTimes: number;
}

const printedItemKey = ({ workbookId, printedRevision, pageId, itemId }: Pick<ChildMark, "workbookId" | "printedRevision" | "pageId" | "itemId">) =>
  JSON.stringify([workbookId, printedRevision, pageId, itemId]);

/** Compute the review from the saved sheet results and effective first tries. Read errors propagate to the caller. */
export async function childStruggleList(books: StruggleStore, marks: MarkSource, childId: string, level: StruggleLevel): Promise<StruggleList> {
  const output: StruggleList = { sheets: [], items: [], sheetsFailedAtLeastThreeTimes: 0 };
  const parentId = await books.parentId(childId);
  if (parentId === null) return output;
  const marksVersion = await marks.version(parentId, childId);
  // Check completion before reading the rows that the rebuild saved.
  const completed = await books.completedResultsRevision(parentId, childId);
  const history = await books.books(childId);
  if (history.some((book) => book.parentId !== parentId)) throw new Error("struggle list: conflicting parents");
  const first = firstIssuedAttempts(await books.issuedSheets(childId, history), history);
  const issuedBookIds = new Set(first.map((row) => row.workbookId));
  const printedLevels = await books.printedLevelIds(childId, history.filter((book) => issuedBookIds.has(book.workbookId)));
  const own = history.filter((book) => printedLevels.get(book.workbookId) === level.id);
  const revisionOf = new Map(own.map((book) => [book.workbookId, book.printedRevision]));
  const issued = first.filter((row) => revisionOf.has(row.workbookId));
  const verifyRead = async () => {
    const neverMarked = marksVersion === 0 && completed === null && !await books.hasSheetResults(parentId, childId);
    if (await marks.version(parentId, childId) !== marksVersion) throw new Error("struggle list: marks changed during read");
    if (completed !== marksVersion && !neverMarked) throw new Error("struggle list: sheet results are pending");
  };
  if (!issued.length) {
    await verifyRead();
    return output;
  }
  const byAttempt = new Map(issued.map((row) => [sheetAttemptKey(row), row.workbookId]));
  const [results, items, effective, legacyReasons] = await Promise.all([
    books.sheetResults(childId, own), books.bookItems(childId, own), marks.marks(parentId, childId), books.legacyReasons(childId, own, issued),
  ]);
  await verifyRead();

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
    const key = sheetAttemptKey(row);
    const result = resultOf.get(key)?.result ?? null;
    const reason = row.reason ?? (row.attempt === 1 ? "new" : legacyReasons.get(key) ?? "unknown");
    const attempt: StruggleAttempt = { workbookId: row.workbookId, attempt: row.attempt, reason, result };
    const attempts = attemptsBySheet.get(row.sheetId);
    if (attempts) attempts.push(attempt);
    else attemptsBySheet.set(row.sheetId, [attempt]);
  }
  for (const [sheetId, attempts] of attemptsBySheet) {
    // A practice-only attempt (UNI-328) never counts as a fail, as in position(); it is never a repeat either.
    if (attempts.filter((row) => row.result === "repeat" && row.reason !== "practice").length >= NUDGE_AFTER_FAILS) output.sheetsFailedAtLeastThreeTimes++;
    const repeatCount = attempts.filter((row) => row.reason === "repeat").length;
    if (repeatCount >= level.thresholds.sheetRepeats) output.sheets.push({ sheetId, repeatCount, attempts: attempts.sort((a, b) => a.attempt - b.attempt) });
  }
  output.sheets.sort((a, b) => a.sheetId.localeCompare(b.sheetId));
  output.items = [...wrongCounts].filter(([, count]) => count >= level.thresholds.itemWrongAnswers)
    .map(([shape, wrongCount]) => ({ shape, wrongCount })).sort((a, b) => a.shape.localeCompare(b.shape));
  return output;
}
