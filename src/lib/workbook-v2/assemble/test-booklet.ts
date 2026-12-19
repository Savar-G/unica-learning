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

export function testBookletDue(where: PositionOutcome): boolean {
  return where.ok && where.queue.length === 0 && where.assumedPassed.length === 0 && where.done.length > 0;
}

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

export interface PlannedBook { input: { snapshot: unknown; book: BookRequestJson }; checks: BookCheckOptions; request: BookRequestJson }

export interface LevelEndInput {
  childId: string;
  snapshot: unknown;
  position: PositionOutcome;
  issued: readonly Pick<IssuedSheet, "sheetId" | "attempt">[];
  struggleSheetIds: readonly string[];
  levelConfig: LevelConfig;
  review: { bookId: string; qrTokens: readonly string[] };
  booklet: { bookId: string; qrTokens: readonly string[]; attempt?: number; history?: BookHistory };
  region?: string;
  scenario?: string;
  history?: BookHistory;
}

export type PacedBook = PlannedBook & { sheets: WorkbookSheet[]; coverFacts: CoverFacts };

export type LevelEndPlan =
  | {
    ok: true;
    review: PacedBook | null;
    booklet: PlannedBook & { groups: TestBookletGroup[]; pages: number; passPercent: number };
  }
  | { ok: false; problems: string[] };

function reviewDays(count: number, pagesPerDay: number): number[] {
  const days: number[] = [];
  for (let left = count, d = 0; left > 0; d++) {
    const take = Math.min(left, sheetsOfDay(d, pagesPerDay));
    days.push(take);
    left -= take;
  }
  return days;
}

function requestOf(input: Omit<NextBookInput, "pagesPerDay" | "position">, entries: QueueEntry[], dayPlan: number[]): { ok: true; request: BookRequestJson } | { ok: false; problems: string[] } {
  const firsts = new Set(dayPlan.map((_, d) => dayPlan.slice(0, d).reduce((n, k) => n + k, 0)));
  const starts = entries.map((_, i) => firsts.has(i));
  const where: ChildPosition = { ok: true, childId: input.childId, queue: entries, done: [], assumedPassed: [], teamNotices: [], mayaNudges: [] };
  const made = physicalRequest({ ...input, pagesPerDay: 2, position: where }, entries, starts);
  return made.ok ? { ok: true, request: { ...made.request, dayPlan } } : made;
}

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
