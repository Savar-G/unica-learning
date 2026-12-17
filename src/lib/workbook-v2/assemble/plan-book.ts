import { contentRulesFor, type WorkbookContentRules } from "../checks/content-rules";
// The request of a child's next book: the first sheets of the queue, an even number of them, each day starting on its
// first sheet, with a QR text for each page and the child's history. Pure: the caller gives the ids and the QR texts, and
// the result is plain JSON for `planBook` and `buildBook`.
import { COVER_PAGES, MAX_SHEETS, MAX_TOTAL_PAGES, dayOf, volumeSchedule, type DayPlan, type Volume } from "./physical-schedule";
import { plainCopy } from "../bank/plain";
import type { Snapshot } from "../bank/snapshot";
import { historyItems, phrasingOf, type BookHistory, type LastAttempt, type SeenPhrasing } from "../build/book-history";
import { readBookRequest } from "../build/book-input";
import type { BuiltBook } from "../build/build-book";
import { checkPageFrame } from "../checks/page-rules";
import type { BookItem } from "../contract";
import { canonicalJson } from "../hash";
import { buildPages } from "../layout/build-pages";
import { SHAPES, type ShapeLibrary } from "../shapes";
import type { ChildPosition, QueueEntry, QueueReason } from "./position";

export { COVER_PAGES, MAX_TOTAL_PAGES, MAX_SHEETS } from "./physical-schedule";

/** `practice` marks the practice-only sheet of a book that ends its level (UNI-328): always its last sheet. */
export interface BookSheetJson { sheetId: string; attempt: number; qr: { front: string; back: string }; startsDay?: true; practice?: true }
/** A book request as plain JSON, as `readBookRequest` reads it. */
export interface BookRequestJson { contentRules?: WorkbookContentRules; bookId: string; childId: string; sheets: BookSheetJson[]; dayPlan?: DayPlan; region?: string; scenario?: string; history?: BookHistory }

export interface BookSize {
  /** Pages a day: a whole-number average. */
  pagesPerDay: number;
  /** Days in the book. Optional when `sheetsCount` is given; when both are given, they must agree. */
  days?: number;
  /** The sheets of the book, when the caller gives them; else pagesPerDay × days / 2. */
  sheetsCount?: number;
}

export interface NextBookInput extends BookSize {
  bookId: string;
  childId: string;
  snapshot: Snapshot;
  position: ChildPosition;
  /** The QR text of each page, two for each sheet, front then back: exactly 2 × the sheets of the book. */
  qrTokens: readonly string[];
  region?: string;
  scenario?: string;
  history?: BookHistory;
}

export type NextBook = { ok: true; request: BookRequestJson; sheets: QueueEntry[] } | { ok: false; problems: string[] };

const isCount = (n: unknown, min: number): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= min;
/** The reasons of the queue of a position: a practice-only sheet is never in it (`ChildPosition.practice`). */
const QUEUE_REASONS: readonly QueueReason[] = ["repeat", "unscanned", "new"];
const show = (value: unknown): string => {
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "symbol") return String(value);
  return JSON.stringify(value) ?? String(value);
};

export function positionProblems(position: unknown): string[] {
  if (typeof position !== "object" || position === null || Array.isArray(position)) return ["The position must be a valid position result."];
  const candidate = position as Record<string, unknown>;
  if (candidate.ok !== true) {
    if (Array.isArray(candidate.problems) && candidate.problems.every((p) => typeof p === "string") && candidate.problems.length > 0) return candidate.problems;
    return ["The position failed and cannot be used to plan a book."];
  }
  if (!Array.isArray(candidate.queue)) return ["The position must have a queue list."];
  const problems: string[] = [];
  candidate.queue.forEach((entry, i) => {
    const at = `The queue entry ${i + 1}`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      problems.push(`${at}: must be an object.`);
      return;
    }
    const { sheetId, attempt, reason } = entry as Record<string, unknown>;
    if (typeof sheetId !== "string" || sheetId.length === 0) problems.push(`${at}: sheetId must be text.`);
    if (!isCount(attempt, 1)) problems.push(`${at}: attempt must be a whole number, 1 or more.`);
    if (typeof reason !== "string" || !QUEUE_REASONS.includes(reason as QueueReason)) problems.push(`${at}: reason must be new, repeat or unscanned.`);
    else if (attempt === 1 && reason !== "new") problems.push(`${at}: attempt 1 cannot have reason ${show(reason)}.`);
    else if (isCount(attempt, 2) && reason === "new") problems.push(`${at}: attempt ${attempt} must have reason "repeat" or "unscanned".`);
  });
  if (candidate.practice !== undefined) {
    if (!Array.isArray(candidate.practice)) return [...problems, "The practice sheets of the position must be a list."];
    candidate.practice.forEach((entry, i) => {
      const { sheetId, attempt, reason } = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
      if (typeof sheetId !== "string" || sheetId.length === 0 || !isCount(attempt, 2) || reason !== "practice") {
        problems.push(`The practice sheet ${i + 1}: must be a sheet id, an attempt 2 or later, and reason "practice".`);
      }
    });
  }
  return problems;
}

/** Validates book size inputs and returns `{ wanted, days }` or the list of problems. */
function readBookSize({ pagesPerDay, days, sheetsCount }: BookSize): { wanted: number; days: number } | string[] {
  const problems: string[] = [];
  if (!isCount(pagesPerDay, 2)) problems.push(`Pages a day must be a whole number, 2 or more, not ${show(pagesPerDay)}.`);
  if (days !== undefined && !isCount(days, 1)) problems.push(`Days must be a whole number, 1 or more, not ${show(days)}.`);
  if (sheetsCount !== undefined && !isCount(sheetsCount, 1)) problems.push(`The sheets of a book must be a whole number, 1 or more, not ${show(sheetsCount)}.`);
  if (days === undefined && sheetsCount === undefined) problems.push("Either days or sheetsCount must be given.");
  if (problems.length > 0) return problems;
  const perDay = pagesPerDay / 2;
  if (days !== undefined && sheetsCount !== undefined && sheetsCount !== Math.floor(perDay * days)) {
    return [`The sheets of a book (${sheetsCount}) must match pagesPerDay × days / 2 (${perDay * days}).`];
  }
  const scheduledDays = days ?? Math.ceil((sheetsCount as number) / perDay);
  if (days === undefined && sheetsCount !== Math.floor(scheduledDays * perDay)) {
    if (pagesPerDay % 2) return [`The sheet count must end on a whole scheduled day at ${pagesPerDay} pages a day.`];
    return [`The sheets of a book (${sheetsCount}) must be a multiple of ${perDay} (${pagesPerDay} pages a day).`];
  }
  const wanted = sheetsCount ?? Math.floor(perDay * (days as number));
  if (wanted > MAX_SHEETS) return [`A book has at most ${MAX_SHEETS} sheets (${2 * MAX_SHEETS} pages and ${COVER_PAGES} cover pages, ${MAX_TOTAL_PAGES} in all), and this one asks for ${wanted}.`];
  return { wanted, days: scheduledDays };
}

/**
 * The sheets of the next book: the first of the queue, up to the size. A book has an even number of sheets, so that its
 * pages and the 4 pages of its cover are a multiple of 4 with no blank page: an odd count takes one more sheet of the
 * queue. When the book takes the whole queue, it ends the level (the queue holds every sheet left to the end of the
 * level), and an odd count adds one practice-only sheet as its last sheet (UNI-328, `withPractice`). It refuses when
 * neither can make an even book.
 */
export function nextBookSheets(position: ChildPosition, size: BookSize): QueueEntry[] | string[] {
  const posProblems = positionProblems(position);
  if (posProblems.length > 0) return posProblems;
  const parsed = readBookSize(size);
  if (Array.isArray(parsed)) return parsed;
  const taken = position.queue.slice(0, parsed.wanted);
  if (taken.length === 0) return ["The queue has 0 sheets, and a book needs an even number of sheets, 2 or more."];
  if (taken.length % 2 === 0) return taken;
  if (position.queue.length > taken.length && taken.length + 1 <= MAX_SHEETS) return position.queue.slice(0, taken.length + 1);
  const practised = taken.length === position.queue.length ? withPractice(position, taken) : null;
  if (practised) return practised;
  return [`The queue has ${position.queue.length} ${position.queue.length === 1 ? "sheet" : "sheets"}, and a book needs an even number of sheets, 2 or more.`];
}

/**
 * The sheets of an odd book that ends the level with its practice-only sheet (UNI-328): the first sheet of
 * `position.practice` (the mastered sheet nearest the end of the level, at its next attempt) that the book does not hold,
 * as the last sheet. Null when there is none, or when the book would have more than MAX_SHEETS sheets.
 */
export function withPractice(position: Pick<ChildPosition, "practice">, chosen: readonly QueueEntry[]): QueueEntry[] | null {
  if (chosen.length % 2 === 0 || chosen.length + 1 > MAX_SHEETS) return null;
  const held = new Set(chosen.map((entry) => entry.sheetId));
  const extra = (position.practice ?? []).find((entry) => !held.has(entry.sheetId));
  return extra ? [...chosen, extra] : null;
}

type Placed = { sheetId: string; attempt: number };
/** Whether every sheet was printed before. The queue has its repeats first, so a short book of them leaves no new sheet. */
export const onlyRepeats = (sheets: readonly Pick<Placed, "attempt">[]): boolean => sheets.length > 0 && sheets.every((sheet) => sheet.attempt > 1);

/** Whether the last sheet shows the end of the level: it is the last one of the level, or the practice-only one (UNI-328). */
const lastSheetEnds = (last: (Placed & { practice: boolean }) | undefined, snapshot: Pick<Snapshot, "sheets">): boolean =>
  last !== undefined && (last.practice || endsSnapshot(last.sheetId, snapshot));

/**
 * Whether a finished book of these sheets may end its level, and so end on a short last day: its last sheet shows it, or
 * it has only repeats. A finished book does not hold the queue, so the planner (`takesWholeQueue`) and the publisher
 * (`PublishRequest.wholeQueue`) compare with the queue before anything is reserved.
 */
export const endsLevel = (sheets: readonly (Placed & { practice: boolean })[], snapshot: Pick<Snapshot, "sheets">): boolean =>
  lastSheetEnds(sheets.at(-1), snapshot) || onlyRepeats(sheets);

/** Whether only repeats were left and the book takes them all. That ends the level too (`nextBookSheets`). */
export const takesWholeQueue = (position: Pick<ChildPosition, "queue">, chosen: readonly QueueEntry[]): boolean =>
  onlyRepeats(chosen) && chosen.length === position.queue.length;

const endsQueue = (position: ChildPosition, chosen: readonly QueueEntry[], snapshot: Pick<Snapshot, "sheets">, repeatsEnd: boolean): boolean => {
  const last = chosen.at(-1);
  return lastSheetEnds(last && { ...last, practice: last.reason === "practice" }, snapshot) || (repeatsEnd && takesWholeQueue(position, chosen));
};

/**
 * The first day, from 0, whose number of sheets is wrong at `pagesPerDay` pages a day, or -1 when every day is right: cumulative targets round down to whole sheets, and the last day may have one more only so that the book has an even number of
 * sheets (product spec 7.2). A book that ends its level (`endsLevel`) may end on a short last day instead: a child who
 * starts late in a level has fewer sheets left than a full book. `lengths` are the sheets of each day in order. The level
 * check of each book (checks/level-check.ts) and the publish input hold a built book to this rule too.
 */
export function wrongDay(lengths: readonly number[], pagesPerDay: number, ends = false): number {
  const count = lengths.reduce((sum, n) => sum + n, 0);
  return lengths.findIndex((n, d) => !isWholeDay(n, d === lengths.length - 1, count, pagesPerDay, d, ends));
}

/** The sheets of day `dayIndex` (from 0) at `pagesPerDay` pages a day: cumulative targets round down to whole sheets. */
export const sheetsOfDay = (dayIndex: number, pagesPerDay: number): number =>
  Math.floor((dayIndex + 1) * pagesPerDay / 2) - Math.floor(dayIndex * pagesPerDay / 2);

/**
 * Whether one day of a book of `count` sheets has the right number of sheets (`wrongDay`). `ends` says that the book ends
 * its level: then its last day may be short, and the book is still an even number of sheets.
 */
export const isWholeDay = (sheets: number, isLast: boolean, count: number, pagesPerDay: number, dayIndex: number, ends = false): boolean => {
  const expected = sheetsOfDay(dayIndex, pagesPerDay);
  if (sheets === expected) return true;
  if (!isLast || count % 2 !== 0) return false;
  return sheets === expected + 1 || (ends && sheets >= 1 && sheets < expected);
};

/**
 * Whether a book whose last sheet is `lastSheetId` ends its level: no sheet of the snapshot comes after it. The place of a
 * sheet in the snapshot decides it; no level is named.
 */
export const endsSnapshot = (lastSheetId: string | undefined, snapshot: Pick<Snapshot, "sheets">): boolean =>
  lastSheetId !== undefined && [...snapshot.sheets.keys()].pop() === lastSheetId;

/** The sheets of each day, from the sheets that start one (the first sheet always does). */
export const dayLengths = (starts: readonly boolean[]): number[] =>
  starts.reduce<number[]>((days, isStart, i) => (isStart || i === 0 ? [...days, 1] : [...days.slice(0, -1), days[days.length - 1] + 1]), []);

/**
 * The day of a sheet, from 1: cumulative targets round down to whole sheets. A sheet past the last day (one that makes the count
 * even) belongs to the last day.
 */
export { dayOf } from "./physical-schedule";

/** Whether a sheet starts a day: the first sheet of its day. */
const startsDay = (index: number, pagesPerDay: number, days: number): boolean => index === 0 || dayOf(index, pagesPerDay, days) !== dayOf(index - 1, pagesPerDay, days);

export interface BookDays { sheets: QueueEntry[]; days: number[]; starts: boolean[] }
interface VolumeDays extends BookDays { volume: Volume; start: number }
type PlanFailure = { ok: false; problems: string[] };

/**
 * The queue prefix and day boundaries before the caller makes QR texts. With the `snapshot`, a book that takes the last sheet
 * of the level, or the last repeats when no new sheet is left, may end on a short last day. `repeatsEnd` false leaves out
 * the second case.
 */
export function planBookDays(position: ChildPosition, input: BookSize, snapshot?: Pick<Snapshot, "sheets">, repeatsEnd = true): ({ ok: true } & BookDays) | PlanFailure {
  const size = readBookSize(input);
  if (Array.isArray(size)) return { ok: false, problems: size };
  const sheets = nextBookSheets(position, input);
  if (typeof sheets[0] === "string") return { ok: false, problems: sheets as string[] };
  return bookDays(position, sheets as QueueEntry[], input.pagesPerDay, size.days, snapshot, repeatsEnd);
}

/**
 * The one short book of a schedule too long for one book (more than MAX_SHEETS sheets), when the sheets left in the queue
 * end the level and fit one book: every sheet of the queue, on the days of the schedule, its last day short. Null when
 * the queue does not end the level in one book of an even number of sheets: then the schedule needs two books.
 */
export function planEndingBook(position: ChildPosition, pagesPerDay: number, days: number, snapshot: Pick<Snapshot, "sheets">, repeatsEnd = true): ({ ok: true } & BookDays) | PlanFailure | null {
  const problems = positionProblems(position);
  if (problems.length > 0) return { ok: false, problems };
  const { queue } = position;
  if (queue.length === 0 || queue.length > MAX_SHEETS) return null;
  const chosen = queue.length % 2 === 0 ? [...queue] : withPractice(position, queue);
  if (!chosen || chosen.length < 2 || chosen.length > MAX_SHEETS) return null;
  if (!endsQueue(position, chosen, snapshot, repeatsEnd)) return null;
  return bookDays(position, chosen, pagesPerDay, days, snapshot, repeatsEnd);
}

/** The days of the chosen sheets at `pagesPerDay` pages a day over `days` days, or the first day that is wrong. */
function bookDays(position: ChildPosition, chosen: QueueEntry[], pagesPerDay: number, days: number, snapshot: Pick<Snapshot, "sheets"> | undefined, repeatsEnd: boolean): ({ ok: true } & BookDays) | PlanFailure {
  // A short queue can leave fewer sheets than the days ask for: the book must still be whole days of this size, unless it
  // ends the level, and then its last day may be short.
  const starts = chosen.map((_, i) => startsDay(i, pagesPerDay, days));
  const lengths = dayLengths(starts);
  const wrong = wrongDay(lengths, pagesPerDay, snapshot !== undefined && endsQueue(position, chosen, snapshot, repeatsEnd));
  if (wrong >= 0) {
    const perDay = sheetsOfDay(wrong, pagesPerDay);
    return { ok: false, problems: [`Day ${wrong + 1} of the book has ${lengths[wrong]} ${lengths[wrong] === 1 ? "sheet" : "sheets"}, and at ${pagesPerDay} pages a day this day needs ${perDay} ${perDay === 1 ? "sheet" : "sheets"} (the last day may have one more, so that the book has an even number of sheets). The queue has ${position.queue.length} ${position.queue.length === 1 ? "sheet" : "sheets"}.`] };
  }
  return { ok: true, sheets: chosen, days: chosen.map((_, i) => dayOf(i, pagesPerDay, days)), starts };
}

/** Split one oversized schedule before assigning either book's IDs or QR texts. */
export function planBookVolumes(position: ChildPosition, pagesPerDay: number, days: number): { ok: true; books: readonly [VolumeDays, VolumeDays] } | PlanFailure {
  const problems = positionProblems(position);
  if (problems.length > 0) return { ok: false, problems };
  const first = volumeSchedule(pagesPerDay, { days, part: 1 });
  const second = volumeSchedule(pagesPerDay, { days, part: 2 });
  if (!first || !second || position.queue.length < second.end) {
    return { ok: false, problems: ["The requested schedule needs more sheets than the queue or two books can hold."] };
  }
  const attempts = position.queue.slice(0, second.end).map(({ sheetId, attempt }) => `${sheetId}/${attempt}`);
  if (new Set(attempts).size !== attempts.length) {
    return { ok: false, problems: ["The schedule has the same sheet attempt more than once."] };
  }
  const book = ({ start, end, days: scheduledDays }: typeof first, part: Volume["part"]): VolumeDays => ({
    volume: { days, part },
    start, days: scheduledDays, sheets: position.queue.slice(start, end),
    starts: scheduledDays.map((day, i) => day !== scheduledDays[i - 1]),
  });
  return { ok: true, books: [book(first, 1), book(second, 2)] };
}

/** The request of the next book, which `planBook` accepts, or every problem. */
export function planNextBook(input: NextBookInput): NextBook {
  const scheduled = planBookDays(input.position, input, input.snapshot);
  if (!scheduled.ok) return scheduled;
  return physicalRequest(input, scheduled.sheets, scheduled.starts);
}

export function physicalRequest(input: NextBookInput, chosen: QueueEntry[], starts: boolean[]): NextBook {
  const tokens = input.qrTokens;
  if (!Array.isArray(tokens) || tokens.length !== 2 * chosen.length) {
    return { ok: false, problems: [`The book has ${chosen.length} sheets, so it needs exactly ${2 * chosen.length} QR texts, and it has ${Array.isArray(tokens) ? tokens.length : 0}.`] };
  }
  if (input.position.childId !== input.childId) return { ok: false, problems: [`The position is of the child "${input.position.childId}", not "${input.childId}".`] };
  const contentRules = contentRulesFor(input.snapshot.level);
  const raw: BookRequestJson = {
    ...(contentRules && { contentRules }),
    bookId: input.bookId,
    childId: input.childId,
    sheets: chosen.map((entry, i) => ({
      sheetId: entry.sheetId, attempt: entry.attempt, qr: { front: tokens[2 * i], back: tokens[2 * i + 1] },
      ...(starts[i] ? { startsDay: true as const } : {}),
      ...(entry.reason === "practice" ? { practice: true as const } : {}),
    })),
    ...(input.region === undefined ? {} : { region: input.region }),
    ...(input.scenario === undefined ? {} : { scenario: input.scenario }),
    ...(input.history === undefined ? {} : { history: input.history }),
  };
  // The engine reads only a plain copy and checks frame layout rules (QR fit, spine/margin zones, marks, footer, time log), so anything `planBook` would refuse on the frame is refused here.
  const plain = plainCopy("The book", raw);
  if (!plain.ok) return plain;
  const read = readBookRequest(plain.value, input.snapshot);
  if (Array.isArray(read)) return { ok: false, problems: read };
  const layout = buildPages(read.sheets.map((s) => ({ ...s, items: [], levelName: input.snapshot.level.name })));
  if (!layout.ok) return { ok: false, problems: layout.problems };
  const sheetsById = new Map(read.sheets.map((s) => [s.sheet.id, s.sheet]));
  const layoutProblems = layout.pages.flatMap((page) => {
    const places = sheetsById.get(page.sheetId)?.[page.side].template.sides[page.side].places ?? [];
    return checkPageFrame(page, places.map((p) => p.slot));
  });
  return layoutProblems.length > 0 ? { ok: false, problems: layoutProblems } : { ok: true, request: plain.value as BookRequestJson, sheets: chosen };
}

export type PrintedHistoryItem = Pick<BookItem, "id" | "sheetId" | "side" | "rowId" | "shape" | "question">;

/**
 * The history of a child from its earlier books, oldest first: each book's question identities in printed order, the last
 * attempt of each sheet with its questions on each side in printed order, and the phrasings of word problems it read.
 * It needs only the id of each book and its items, whose ids name their sheet and attempt (`<sheet>/<attempt>/...`).
 */
export function historyFromBooks(books: readonly { record: Pick<BuiltBook["record"], "bookId">; items: readonly PrintedHistoryItem[] }[], shapes: ShapeLibrary = SHAPES): BookHistory {
  const last = new Map<string, LastAttempt>();
  const phrasings = new Map<string, SeenPhrasing>();
  const history: BookHistory = { books: [], lastAttempts: [], seenPhrasings: [] };
  for (const book of books) {
    const items = historyItems(book.items, shapes);
    history.books.push({ bookId: book.record.bookId, items });
    const attempts = new Map<string, number>();
    for (const item of book.items) attempts.set(item.sheetId, Math.max(Number(item.id.split("/")[1]), attempts.get(item.sheetId) ?? 0));
    for (const [sheetId, attempt] of attempts) {
      if ((last.get(sheetId)?.attempt ?? 0) > attempt) continue;
      const own = book.items.flatMap((item, i) => (item.sheetId === sheetId && item.id.startsWith(`${sheetId}/${attempt}/`) ? [{ item, key: items[i].key }] : []));
      last.set(sheetId, { sheetId, attempt, items: own.map(({ item, key }) => ({ shape: item.shape, key, side: item.side, rowId: item.rowId, form: canonicalJson(item.question) })) });
    }
    for (const item of book.items) {
      const seen = phrasingOf(item);
      if (seen) phrasings.set(`${seen.question}/${seen.phrasing}`, seen);
    }
  }
  return { ...history, lastAttempts: [...last.values()], seenPhrasings: [...phrasings.values()] };
}
