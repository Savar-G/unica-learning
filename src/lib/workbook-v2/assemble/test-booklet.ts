// The level test (UNI-254, product spec 7.4 and 7.5): when a child has mastered every sheet from their start sheet to the
// end of the level, the next book holds the review of their struggle list and the level test as its own small booklet.
// This file holds the trigger and the review; the booklet is made in test-booklet-snapshot.ts. Pure, with no decision on a
// level: the place of a sheet in the snapshot and the numbers of the config decide everything.
import { validateSnapshot, type Snapshot, type TemplateLibrary } from "../bank/snapshot";
import type { BookHistory } from "../build/book-history";
import { wholeBook, type BookCheckOptions } from "../checks/book-input";
import { TEMPLATES } from "../layout/templates";
import { SHAPES, type ShapeLibrary } from "../shapes";
import { readLevelConfig, readTestBooklet, type LevelConfig, type ReadLevelConfig } from "./level-config";
import { COVER_PAGES, MAX_SHEETS, MAX_TOTAL_PAGES, physicalRequest, sheetsOfDay, withPractice, type BookRequestJson, type NextBookInput } from "./plan-book";
import type { ChildPosition, PositionOutcome, IssuedSheet, PositionSnapshot, QueueEntry } from "./position";
import { testBookletSnapshot, type TestBookletGroup } from "./test-booklet-snapshot";
import { coverFactsOf, type CoverFacts, type WorkbookSheet } from "./workbook-plan";

/**
 * Whether the level test is due (UNI-328): every sheet from the child's start sheet to the last sheet of the level has a
 * mastered result. The position starts at the start sheet (`position`), so the sheets before it, never issued, are never
 * needed, and its queue holds every sheet that is not done: a repeat (a late failing mark reopens a sheet the same way), a
 * sheet whose book came back mostly unscanned, or a sheet never issued. A sheet that only counts as passed until its marks
 * arrive (`assumedPassed`) does not count, so the test waits for its marks. A practice-only attempt never changes the
 * position, so its marks, its fail or its missing scan never hold the test back. The struggle review comes before the
 * test: `planLevelEnd` is the only plan of the booklet, and it plans the review first, in the same delivery.
 */
export function testBookletDue(where: PositionOutcome): boolean {
  return where.ok && where.queue.length === 0 && where.assumedPassed.length === 0 && where.done.length > 0;
}

/**
 * The review sheets of the book after the last mastered sheet: each sheet of the struggle list
 * (workbook-v2-results/struggle.ts) printed again as a repeat with new numbers (its next attempt), in the order of the
 * level, as the level check of each book wants repeats. Every problem, when a sheet is not of the level, was never issued
 * or is named twice.
 */
export function reviewEntries(struggleSheetIds: readonly string[], issued: readonly Pick<IssuedSheet, "sheetId" | "attempt">[], snapshot: PositionSnapshot): QueueEntry[] | string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const id of struggleSheetIds) {
    if (!snapshot.sheets.has(id)) problems.push(`The struggle list names ${JSON.stringify(id)}, which is not a sheet of the level.`);
    else if (!issued.some((s) => s.sheetId === id)) problems.push(`The struggle list names ${JSON.stringify(id)}, which was never issued.`);
    else if (seen.has(id)) problems.push(`The struggle list names ${JSON.stringify(id)} more than once.`);
    seen.add(id);
  }
  if (problems.length > 0) return problems;
  return [...snapshot.sheets.keys()].filter((id) => seen.has(id)).map((sheetId) => ({
    sheetId, attempt: Math.max(...issued.filter((s) => s.sheetId === sheetId).map((s) => s.attempt)) + 1, reason: "repeat" as const,
  }));
}

/** One book of the delivery, ready for `buildBook`: its input, the checks of a whole book it must pass, and its request. */
export interface PlannedBook { input: { snapshot: unknown; book: BookRequestJson }; checks: BookCheckOptions; request: BookRequestJson }

export interface LevelEndInput {
  childId: string;
  /** The JSON of the level's snapshot: the review is built from it, and the booklet from its own snapshot made from it. */
  snapshot: unknown;
  /** The child's position in the level (`position`): the trigger. */
  position: PositionOutcome;
  /** Every issued attempt of the level's sheets, for the attempt of each review sheet. */
  issued: readonly Pick<IssuedSheet, "sheetId" | "attempt">[];
  /** The sheets of the struggle list (workbook-v2-results/struggle.ts). */
  struggleSheetIds: readonly string[];
  /** The pace of the review and the numbers of the level test, as data. */
  levelConfig: LevelConfig;
  /** The review book: its id and the QR text of each page, two for each struggle sheet. */
  review: { bookId: string; qrTokens: readonly string[] };
  /** The booklet: its id, the QR text of each page (its pages), and its attempt (1, or later for a retest after a fail). */
  booklet: { bookId: string; qrTokens: readonly string[]; attempt?: number; history?: BookHistory };
  region?: string;
  scenario?: string;
  /** The child's history in the level, for the review's new numbers. */
  history?: BookHistory;
}

/** A book of chosen sheets at the level's pace: the struggle review, or the practice after a failed level test. */
export type PacedBook = PlannedBook & { sheets: WorkbookSheet[]; coverFacts: CoverFacts };

export type LevelEndPlan =
  | {
    ok: true;
    /** The struggle review, or null when the list is empty. */
    review: PacedBook | null;
    /** The level test booklet: one item group a topic, one sitting with a start and finish time, and its pass mark. */
    booklet: PlannedBook & { groups: TestBookletGroup[]; pages: number; passPercent: number };
  }
  | { ok: false; problems: string[] };

/** The sheets of each day of `count` sheets at `pagesPerDay` pages a day; the last day may be short. */
function reviewDays(count: number, pagesPerDay: number): number[] {
  const days: number[] = [];
  for (let left = count, d = 0; left > 0; d++) {
    const take = Math.min(left, sheetsOfDay(d, pagesPerDay));
    days.push(take);
    left -= take;
  }
  return days;
}

/** A request for some sheets with an explicit day plan, checked as `planNextBook` checks a request. */
function requestOf(input: Omit<NextBookInput, "pagesPerDay" | "position">, entries: QueueEntry[], dayPlan: number[]): { ok: true; request: BookRequestJson } | { ok: false; problems: string[] } {
  const firsts = new Set(dayPlan.map((_, d) => dayPlan.slice(0, d).reduce((n, k) => n + k, 0)));
  const starts = entries.map((_, i) => firsts.has(i));
  const where: ChildPosition = { ok: true, childId: input.childId, queue: entries, done: [], assumedPassed: [], teamNotices: [], mayaNudges: [] };
  const made = physicalRequest({ ...input, pagesPerDay: 2, position: where }, entries, starts);
  return made.ok ? { ok: true, request: { ...made.request, dayPlan } } : made;
}

/**
 * The chosen sheets of a book that ends its level, made even (UNI-328): an odd number of sheets adds one practice-only sheet
 * as its last sheet (`withPractice`), the mastered sheet nearest the end of the level that the book does not hold. Every
 * problem, named after `what`, when no sheet is left to add or the book would be too big.
 */
export function evenBookSheets(position: Pick<ChildPosition, "practice">, chosen: QueueEntry[], what: string): QueueEntry[] | string[] {
  let queue = chosen;
  if (queue.length % 2 !== 0) {
    const practised = withPractice(position, queue);
    if (!practised) return [`${what} has ${queue.length} ${queue.length === 1 ? "sheet" : "sheets"}, and no mastered sheet is left to add as a practice-only sheet to make an even book.`];
    queue = practised;
  }
  if (queue.length > MAX_SHEETS) {
    return [`${what} has ${queue.length} sheets, and a book has at most ${MAX_SHEETS} sheets (${2 * MAX_SHEETS} pages and ${COVER_PAGES} cover pages, ${MAX_TOTAL_PAGES} in all).`];
  }
  return queue;
}

/**
 * The book of `queue` at the config's pace with an explicit day plan (full days, the last one short), its request checked
 * as `planNextBook` checks a request, its sheets with their days and pages, and its cover facts.
 */
export function pacedBook(
  shared: Pick<NextBookInput, "childId" | "region" | "scenario">,
  book: { bookId: string; qrTokens: readonly string[]; history?: BookHistory },
  raw: unknown, snapshot: Snapshot, queue: QueueEntry[], pace: ReadLevelConfig,
): { ok: true; book: PacedBook } | { ok: false; problems: string[] } {
  const days = reviewDays(queue.length, pace.pagesPerDay);
  const made = requestOf({ ...shared, bookId: book.bookId, snapshot, qrTokens: book.qrTokens, ...(book.history ? { history: book.history } : {}) }, queue, days);
  if (!made.ok) return made;
  const dayOfSheet = days.flatMap((count, d) => Array<number>(count).fill(d + 1));
  const sheets = queue.map((entry, i): WorkbookSheet => {
    const { firstPage } = snapshot.sheets.get(entry.sheetId)!;
    return { ...entry, day: dayOfSheet[i], pages: [firstPage, firstPage + 1] };
  });
  return {
    ok: true,
    book: { input: { snapshot: raw, book: made.request }, checks: wholeBook(pace.pagesPerDay), request: made.request, sheets, coverFacts: coverFactsOf(sheets, snapshot, pace) },
  };
}

/**
 * The delivery after the last mastered sheet of the level (UNI-254): the review of the struggle list, its sheets printed
 * again as repeats at the config's pace, and the level test as its own booklet (testBookletSnapshot): one item group for
 * each topic, every page in one sitting so that its first page has the start and finish time, no score box and no time
 * limit. Both are requests for `buildBook`, each a whole book that the three checks of each book judge. A review of an odd
 * number of sheets adds one practice-only sheet as its last sheet (UNI-328, `withPractice`): the mastered sheet nearest
 * the end of the level that is not on the struggle list. Refused while the test is not due (`testBookletDue`).
 */
export function planLevelEnd(input: LevelEndInput, shapes: ShapeLibrary = SHAPES, templates: TemplateLibrary = TEMPLATES): LevelEndPlan {
  const pace = readLevelConfig(input.levelConfig);
  if (!pace.ok) return pace;
  const test = readTestBooklet(input.levelConfig);
  if (!test.ok) return test;
  if (!testBookletDue(input.position)) {
    return { ok: false, problems: ["The level test is not due: a sheet from the start sheet to the end of the level has no mastered result."] };
  }
  const bank = validateSnapshot(input.snapshot, shapes, templates);
  if (!bank.ok) return bank;
  const entries = reviewEntries(input.struggleSheetIds, input.issued, bank.snapshot);
  if (typeof entries[0] === "string") return { ok: false, problems: entries as string[] };
  const queue = evenBookSheets(input.position as ChildPosition, entries as QueueEntry[], "The struggle review");
  if (typeof queue[0] === "string") return { ok: false, problems: queue as string[] };
  const shared = { childId: input.childId, ...(input.region === undefined ? {} : { region: input.region }), ...(input.scenario === undefined ? {} : { scenario: input.scenario }) };

  let review: PacedBook | null = null;
  if (queue.length > 0) {
    const made = pacedBook(shared, { ...input.review, ...(input.history ? { history: input.history } : {}) }, input.snapshot, bank.snapshot, queue as QueueEntry[], pace.config);
    if (!made.ok) return made;
    review = made.book;
  }

  const { pages, itemsPerTopic, passPercent } = test.booklet;
  const booklet = testBookletSnapshot(input.snapshot, { pages, itemsPerTopic }, shapes, templates);
  if (!booklet.ok) return booklet;
  const own = validateSnapshot(booklet.snapshot, shapes, templates);
  if (!own.ok) return own;
  const attempt = input.booklet.attempt ?? 1;
  const bookletEntries = booklet.sheetIds.map((sheetId): QueueEntry => ({ sheetId, attempt, reason: attempt === 1 ? "new" : "repeat" }));
  const made = requestOf({ ...shared, bookId: input.booklet.bookId, snapshot: own.snapshot, qrTokens: input.booklet.qrTokens, ...(input.booklet.history ? { history: input.booklet.history } : {}) }, bookletEntries, [bookletEntries.length]);
  if (!made.ok) return made;
  return {
    ok: true, review,
    booklet: { input: { snapshot: booklet.snapshot, book: made.request }, checks: wholeBook(pages), request: made.request, groups: booklet.groups, pages, passPercent },
  };
}
