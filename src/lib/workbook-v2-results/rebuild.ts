// Rebuilds the stored results of a child's v2 sheets from the current effective first-try marks (architecture spec 9.3:
// "Rebuilt when a mark changes"). It reads the marks version before the marks, so a result is never newer than its
// version says; the store keeps the newest version and skips an older rebuild that finishes late.
import { LEVEL_MASTERY_PERCENTS } from "@/lib/workbook-v2/assemble/level-config";
import { sheetResults, type ResultConfig } from "@/lib/workbook-v2/results/sheet-results";
import { firstIssuedAttempts, sheetAttemptKey } from "./issuance";
import { matchesPrintedItem } from "./marks";
import type { BookRow, BookStore, MarkSource, SheetResultWrite } from "./types";

export interface RebuildDeps {
  books: BookStore;
  marks: MarkSource;
  /** The mastery line of a book; `masteryConfigFor(bookLevelNames(book))` when not given. Null: the book has no result yet. */
  configFor?: (book: BookRow) => ResultConfig | null;
}

export type RebuildOutcome =
  | { status: "no-v2-books" }
  | { status: "books-unavailable" }
  | { status: "written"; marksVersion: number; written: number; stale: number; problems: string[] }
  | { status: "refused"; reason: string; problems: string[] };

/** The level names of a book, as the snapshot names them: its own name (Calc 1, Calc 2), or each of its level numbers. */
export const bookLevelNames = (book: Pick<BookRow, "levels" | "levelName">): string[] =>
  book.levelName === undefined ? book.levels.map(String) : [book.levelName];

/**
 * The mastery line of a book's level names, from the level mastery table (product spec 7.3: 90% at Levels 1 to 6, 80% from
 * Level 7, Calc 1 and Calc 2). This picks a config by its data and decides nothing itself. Null when a level has no
 * config, when the book names no level, or when the levels of the book disagree.
 */
export function masteryConfigFor(levelNames: readonly string[]): ResultConfig | null {
  const percents = new Set(levelNames.map((name) => LEVEL_MASTERY_PERCENTS.find((p) => p.names.includes(name))?.masteryPercent));
  const [only] = [...percents];
  return percents.size === 1 && only !== undefined ? { masteryPercent: only } : null;
}

export async function rebuildSheetResults(deps: RebuildDeps, childId: string): Promise<RebuildOutcome> {
  let initialBooks: BookRow[];
  try { initialBooks = await deps.books.books(childId); }
  catch { return { status: "books-unavailable" }; }
  if (initialBooks.length === 0) return { status: "no-v2-books" };
  const parentId = initialBooks[0].parentId;
  const marksVersion = await deps.marks.version(parentId, childId);
  // Any book that already has marks at this revision must be visible in the scoring read.
  const [books, marks, items, issued] = await Promise.all([
    deps.books.books(childId), deps.marks.marks(parentId, childId), deps.books.bookItems(childId), deps.books.issuedSheets(childId),
  ]);
  const scoringBookIds = new Set(books.map((book) => book.workbookId));
  const first = firstIssuedAttempts(issued.filter((row) => scoringBookIds.has(row.workbookId)), books);
  const firstWorkbook = new Map(first.map((row) => [sheetAttemptKey(row), row.workbookId]));
  const configFor = deps.configFor ?? ((book: BookRow) => masteryConfigFor(bookLevelNames(book)));
  const rows: SheetResultWrite[] = [];
  const problems: string[] = [];
  for (const book of books) {
    const printedRevision = book.printedRevision;
    if (printedRevision === null) continue;
    const own = items.filter((i) => i.workbookId === book.workbookId && i.printedRevision === printedRevision
      && (firstWorkbook.get(sheetAttemptKey(i)) ?? i.workbookId) === i.workbookId);
    if (own.length === 0) continue;
    const config = configFor(book);
    if (!config) {
      problems.push(`Book ${book.number}: no mastery line for its levels (${bookLevelNames(book).join(", ")}).`);
      continue;
    }
    const byItem = new Map(own.map(i => [i.itemId, i]));
    const ownMarks = marks
      .filter(m => {
        const item = byItem.get(m.itemId);
        return item && matchesPrintedItem(m, item);
      })
      .map((m) => ({ itemId: m.itemId, firstTry: m.firstTry }));
    const outcome = sheetResults(ownMarks, own.map((i) => ({ id: i.itemId, sheetId: i.sheetId, attempt: i.attempt })), config);
    if (!outcome.ok) {
      problems.push(...outcome.problems.map((p) => `Book ${book.number}: ${p}`));
      continue;
    }
    rows.push(...outcome.sheets.map((s) => ({
      workbookId: book.workbookId, printedRevision, sheetId: s.sheetId, attempt: s.attempt,
      itemsTotal: s.total, itemsScored: s.itemsScored, mistakes: s.mistakes, result: s.result,
    })));
  }
  if (rows.length === 0) {
    if (problems.length === 0) await deps.books.recordResultsRevision(childId, marksVersion);
    return { status: "written", marksVersion, written: 0, stale: 0, problems };
  }
  const written = await deps.books.writeSheetResults(childId, marksVersion, rows);
  if (written.status === "refused") return { status: "refused", reason: written.reason, problems };
  if (problems.length === 0) await deps.books.recordResultsRevision(childId, marksVersion);
  return { status: "written", marksVersion, written: written.written, stale: written.stale, problems };
}
