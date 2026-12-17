// A book planned from a level config: the request of `planNextBook` at the config's pace, the day and printed pages of
// each sheet, and the facts that the 4 cover pages print. Workbook 1 is the same for every child who starts at the same
// sheet of a level: the queue, the config and the snapshot decide the sheets, and only the child's id (and so the
// numbers of the questions and the QR texts) differs. Pure, with no decision on a level: the config is data.
import type { Volume } from "./physical-schedule";
import type { Snapshot, SnapshotSheet } from "../bank/snapshot";
import { readLevelConfig, type LevelConfig, type ReadLevelConfig } from "./level-config";
import { COVER_PAGES, MAX_SHEETS, physicalRequest, planBookVolumes, dayOf, planNextBook, type BookRequestJson, type NextBookInput } from "./plan-book";
import { applyPaceChoice, type PacePreference, type PaceResult } from "./pace-choice";
import type { MayaNudge, QueueEntry } from "./position";

export interface WorkbookPlanInput extends Omit<NextBookInput, "pagesPerDay" | "days" | "sheetsCount"> {
  /** The pace and the mastery line of the book, as data. */
  levelConfig: LevelConfig;
  /**
   * The parent's saved choice for this book, with the starting pace range for the child's level. The book's pace is the
   * `levelConfig` pace (that of the child's last book) moved by one sheet a day, or only calibrated to a day under 25
   * minutes for "keep". Without it, the book is planned at the config's pace, as before. The caller needs the new pace
   * before it makes the QR texts (`applyPaceChoice` gives it): a book has 2 QR texts for each sheet.
   */
  secondBookId?: string;
  paceChoice?: PacePreference;
}

/** A sheet of the book: its place in the queue, its day from 1, and its printed page numbers (front, back), as `IssuedSheet.pages` wants them. */
export interface WorkbookSheet extends QueueEntry { day: number; pages: [number, number] }

export interface CoverTopic { id: string; code: string; title: string }

export interface DayCoverFact {
  /** The day, from 1. */
  day: number;
  /** The sheets of the day, in the order of the book. */
  sheetIds: string[];
  /** The count of the sheets of the day. */
  sheets: number;
  /**
   * The first and last interior pages of the day. Interior page 1 is the front of the first sheet, the first page after
   * the inside front cover. These are places in the booklet; the page number printed on a sheet is its bank page.
   */
  startPage: number;
  endPage: number;
  /** Every topic of the day, each one time, in the order the day meets them. There is no limit on topics a day. */
  topics: CoverTopic[];
  /** The sheets of the day that are a repeat (attempt 2 or later, not a practice-only sheet). */
  repeatCount: number;
}

export interface CoverFacts {
  coverPages: typeof COVER_PAGES;
  /** Two pages for each sheet. */
  interiorPages: number;
  /** Interior and cover pages: a multiple of 4, at most MAX_TOTAL_PAGES. */
  totalPages: number;
  pagesPerDay: number;
  minutesPerPage: number;
  days: DayCoverFact[];
}

export type PhysicalBook = { volume?: Volume; request: BookRequestJson; sheets: WorkbookSheet[]; coverFacts: CoverFacts };

export type WorkbookPlan =
  | { ok: true; books: PhysicalBook[]; request: BookRequestJson; sheets: WorkbookSheet[]; coverFacts: CoverFacts; mayaNudges: MayaNudge[]; teamNotices: string[]; pace?: PaceResult }
  | { ok: false; problems: string[] };

/** The day and printed pages of each chosen sheet, at the config's pace. */
export function workbookSheets(chosen: readonly QueueEntry[], snapshot: Snapshot, pace: ReadLevelConfig): WorkbookSheet[] {
  return chosen.map((entry, i) => {
    const sheet = snapshot.sheets.get(entry.sheetId);
    if (!sheet) throw new Error(`the sheet "${entry.sheetId}" is not in the snapshot`);
    return { ...entry, day: dayOf(i, pace.pagesPerDay, pace.days), pages: [sheet.firstPage, sheet.firstPage + 1] };
  });
}

/**
 * The facts that the cover prints: its size and, for each day that has sheets, the sheets, pages and topics. It reads only
 * the sheet, attempt and day of each sheet and the pace's pages a day and minutes a page, so a stored book's cover is made
 * again from its saved input with the same code.
 */
export function coverFactsOf(sheets: readonly (Pick<WorkbookSheet, "sheetId" | "attempt" | "day"> & Partial<Pick<WorkbookSheet, "reason">>)[], snapshot: { sheets: ReadonlyMap<string, Pick<SnapshotSheet, "topic">> }, pace: Pick<ReadLevelConfig, "pagesPerDay" | "minutesPerPage">): CoverFacts {
  const days: DayCoverFact[] = [];
  sheets.forEach((planned, i) => {
    const sheet = snapshot.sheets.get(planned.sheetId);
    if (!sheet) throw new Error(`the sheet "${planned.sheetId}" is not in the snapshot`);
    let fact = days.at(-1);
    if (!fact || fact.day !== planned.day) {
      fact = { day: planned.day, sheetIds: [], sheets: 0, startPage: 2 * i + 1, endPage: 2 * i + 2, topics: [], repeatCount: 0 };
      days.push(fact);
    }
    fact.sheetIds.push(planned.sheetId);
    fact.sheets += 1;
    fact.endPage = 2 * i + 2;
    if (planned.attempt > 1 && planned.reason !== "practice") fact.repeatCount += 1;
    const { id, code, title } = sheet.topic;
    if (!fact.topics.some((t) => t.id === id)) fact.topics.push({ id, code, title });
  });
  const interiorPages = 2 * sheets.length;
  return { coverPages: COVER_PAGES, interiorPages, totalPages: interiorPages + COVER_PAGES, pagesPerDay: pace.pagesPerDay, minutesPerPage: pace.minutesPerPage, days };
}

/** Plan the requested schedule in queue order, with an independent request and cover for each physical book. */
export function planWorkbook(input: WorkbookPlanInput): WorkbookPlan {
  const asked = input.paceChoice ? applyPaceChoice(input.levelConfig, input.paceChoice.range, input.paceChoice.choice) : null;
  if (asked && !asked.ok) return asked;
  const read = readLevelConfig(asked ? asked.config : input.levelConfig);
  if (!read.ok) return read;
  const pace = read.config;
  const size = { ...input, pagesPerDay: pace.pagesPerDay, days: pace.days, sheetsCount: undefined };
  const wanted = Math.floor(pace.days * pace.pagesPerDay / 2);
  const books: PhysicalBook[] = [];
  if (wanted <= MAX_SHEETS) {
    const next = planNextBook(size);
    if (!next.ok) return next;
    const sheets = workbookSheets(next.sheets, input.snapshot, pace);
    books.push({ request: next.request, sheets, coverFacts: coverFactsOf(sheets, input.snapshot, pace) });
  } else {
    const split = planBookVolumes(input.position, pace.pagesPerDay, pace.days);
    if (!split.ok) return split;
    const count = split.books[0].sheets.length + split.books[1].sheets.length;
    if (input.childId !== input.position.childId || input.secondBookId === input.bookId)
      return { ok: false, problems: ["Both books need distinct IDs and the child's own queue."] };
    if (input.qrTokens?.length !== count * 2 || new Set(input.qrTokens).size !== count * 2)
      return { ok: false, problems: [`The two books need ${count * 2} distinct QR texts.`] };
    for (const { volume, start, days, sheets: chosen, starts } of split.books) {
      const next = physicalRequest({ ...size, bookId: start ? input.secondBookId ?? `${input.bookId}-2` : input.bookId,
        qrTokens: input.qrTokens.slice(start * 2, (start + chosen.length) * 2) }, chosen, starts);
      if (!next.ok) return next;
      const sheets = workbookSheets(chosen, input.snapshot, pace).map((s, i) => ({ ...s, day: days[i] }));
      const coverFacts = coverFactsOf(sheets, input.snapshot, pace);
      books.push({ volume, request: next.request, coverFacts, sheets: sheets.map(s => ({ ...s, day: s.day - days[0] + 1 })) });
    }
  }
  for (const { sheets } of books) {
    const items = sheets.reduce((sum, { sheetId }) => {
      const sheet = input.snapshot.sheets.get(sheetId)!;
      return sum + [...sheet.front.rows, ...sheet.back.rows].reduce((count, row) => count + row.items, 0);
    }, 0);
    if (items > pace.maxItemsPerBook) return { ok: false, problems: [`This level allows ${pace.maxItemsPerBook} items per book. This book has ${items}.`] };
  }
  return {
    ok: true, books, ...books[0],
    mayaNudges: input.position.mayaNudges, teamNotices: input.position.teamNotices,
    ...(asked ? { pace: asked.pace } : {}),
  };
}
