// The pace of a child's next book from Workbook 2: the pace of the last book, calibrated so a day takes less than 25
// minutes, then moved by one whole sheet (2 pages a day) when the parent asked for more or fewer pages. Pure, with no
// decision on a level: the range of pages a day is data that the caller picks for the child's level.
import { DEFAULT_DAYS, type LevelConfig } from "./level-config";

export const PACE_CHOICES = ["more", "fewer", "keep"] as const;
export type PaceChoice = (typeof PACE_CHOICES)[number];

/** A day takes less than this many minutes, unless the parent asked for more pages. */
export const DAY_MINUTES_LIMIT = 25;
/** A sheet is two pages, so a change of one sheet a day is two pages a day. */
export const SHEET_PAGES = 2;
/** The most pages of a printed book, its 4 cover pages included (product spec 7.2). Kept here so this file needs no printing code. */
const BOOK_PAGE_LIMIT = 120;
const COVER_PAGES = 4;

/** The pages a day that a level allows, both even whole numbers. */
export interface PaceRange { min: number; max: number }

/**
 * Allowed daily page counts, keyed by the level name stored in the snapshot.
 */
export const PACE_RANGES: readonly { names: readonly string[]; range: PaceRange }[] = [
  { names: ["2", "3", "4", "5", "6"], range: { min: 8, max: 10 } },
  { names: ["7", "8", "9"], range: { min: 6, max: 8 } },
  { names: ["10", "11", "12"], range: { min: 4, max: 6 } },
];

export const isPaceChoice = (value: unknown): value is PaceChoice => typeof value === "string" && (PACE_CHOICES as readonly string[]).includes(value);

/**
 * What happened to the pace:
 * - `more` and `fewer`: moved by one sheet in the asked direction.
 * - `kept`: the same pace.
 * - `shortened`: kept, but the pace was cut so a day takes less than 25 minutes.
 * - `at-most` and `at-least`: the parent asked for more (fewer) and the pace is already at the most (fewest) that the level
 *   or the 120-page book allows, so it did not change.
 */
export type PaceOutcome = "more" | "fewer" | "kept" | "shortened" | "at-most" | "at-least";

export interface PaceResult {
  choice: PaceChoice;
  /** The pages a day of the last book. */
  from: number;
  /** The pages a day of the next book. */
  pagesPerDay: number;
  /** The minutes of a day at the next book's pace. */
  minutesPerDay: number;
  outcome: PaceOutcome;
}

export interface PaceInput {
  /** Pages a day of the child's last book (for Workbook 2, the level's Workbook 1 pace). */
  base: number;
  /** The minutes that one page takes: the level's estimate, or the child's own time logs when the caller has them. */
  minutesPerPage: number;
  /** The days of the next book. */
  days: number;
  range: PaceRange;
  choice: PaceChoice;
}

const isEvenWhole = (n: unknown, min: number): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= min && n % 2 === 0;

/** The most pages a day that a book of `days` days can have: its cover and pages at most 120, in whole sheets. */
export const bookPagesPerDayCap = (days: number): number => {
  const pages = Math.floor((BOOK_PAGE_LIMIT - COVER_PAGES) / days);
  return pages - (pages % SHEET_PAGES);
};

/** The pace of the next book, or every problem with the input. */
export function choosePace(input: PaceInput): ({ ok: true } & PaceResult) | { ok: false; problems: string[] } {
  const { base, minutesPerPage, days, range, choice } = input;
  const problems: string[] = [];
  if (!isEvenWhole(base, 2)) problems.push(`Pages a day must be an even whole number, 2 or more, not ${String(base)}.`);
  if (typeof minutesPerPage !== "number" || !Number.isFinite(minutesPerPage) || minutesPerPage <= 0) problems.push(`Minutes a page must be a number more than 0, not ${String(minutesPerPage)}.`);
  if (typeof days !== "number" || !Number.isSafeInteger(days) || days < 1) problems.push(`Days must be a whole number, 1 or more, not ${String(days)}.`);
  if (!isEvenWhole(range?.min, 2) || !isEvenWhole(range?.max, 2) || range.min > range.max) problems.push("The pace range must be two even whole numbers, 2 or more, with the least first.");
  if (!isPaceChoice(choice)) problems.push(`The choice must be more, fewer or keep, not ${String(choice)}.`);
  if (problems.length > 0) return { ok: false, problems };

  const cap = Math.min(range.max, bookPagesPerDayCap(days));
  if (cap < range.min) return { ok: false, problems: [`A book of ${days} days cannot have ${range.min} pages a day within ${BOOK_PAGE_LIMIT} pages.`] };
  const within = (pages: number) => Math.min(Math.max(pages, range.min), cap);
  const start = within(base);
  const result = (pagesPerDay: number, outcome: PaceOutcome) => ({ ok: true as const, choice, from: base, pagesPerDay, minutesPerDay: pagesPerDay * minutesPerPage, outcome });

  if (choice === "more") return start + SHEET_PAGES <= cap ? result(start + SHEET_PAGES, "more") : result(start, "at-most");
  if (choice === "fewer") return start - SHEET_PAGES >= range.min ? result(start - SHEET_PAGES, "fewer") : result(start, "at-least");
  let pages = start;
  while (pages * minutesPerPage >= DAY_MINUTES_LIMIT && pages - SHEET_PAGES >= range.min) pages -= SHEET_PAGES;
  return result(pages, pages === base ? "kept" : "shortened");
}

/** The level config of the next book: the same config at the chosen pace. */
export function applyPaceChoice(config: LevelConfig, range: PaceRange, choice: PaceChoice): { ok: true; config: LevelConfig; pace: PaceResult } | { ok: false; problems: string[] } {
  const chosen = choosePace({ base: config.pagesPerDay, minutesPerPage: config.minutesPerPage, days: config.days ?? DEFAULT_DAYS, range, choice });
  if (!chosen.ok) return chosen;
  const pace: PaceResult = { choice: chosen.choice, from: chosen.from, pagesPerDay: chosen.pagesPerDay, minutesPerDay: chosen.minutesPerDay, outcome: chosen.outcome };
  return { ok: true, config: { ...config, pagesPerDay: pace.pagesPerDay }, pace };
}
