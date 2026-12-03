import { DEFAULT_DAYS, type LevelConfig } from "./level-config";

export const PACE_CHOICES = ["more", "fewer", "keep"] as const;
export type PaceChoice = (typeof PACE_CHOICES)[number];

/** A day takes less than this many minutes, unless the parent asked for more pages. */
export const DAY_MINUTES_LIMIT = 25;
/** A sheet is two pages, so a change of one sheet a day is two pages a day. */
export const SHEET_PAGES = 2;
/** The level’s starting range. Parent choices can move outside it. */
export interface PaceRange { min: number; max: number }
export interface PacePreference { choice: PaceChoice; range: PaceRange }

/**
 * Starting pace bands, keyed by the level name stored in the snapshot.
 */
export const PACE_RANGES: readonly { names: readonly string[]; range: PaceRange }[] = [
  { names: ["1", "2", "3", "4", "5", "6"], range: { min: 8, max: 10 } },
  { names: ["7", "8", "9"], range: { min: 6, max: 8 } },
  { names: ["10", "11", "12", "Calc 1", "Calc 2"], range: { min: 4, max: 6 } },
];

export const isPaceChoice = (value: unknown): value is PaceChoice => typeof value === "string" && (PACE_CHOICES as readonly string[]).includes(value);

export type PaceOutcome = "more" | "fewer" | "kept" | "shortened" | "at-least";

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
export const isPaceRange = (range: PaceRange | undefined): range is PaceRange =>
  isEvenWhole(range?.min, 2) && isEvenWhole(range?.max, 2) && range.min <= range.max;

/** The pace of the next book, or every problem with the input. */
export function choosePace(input: PaceInput): ({ ok: true } & PaceResult) | { ok: false; problems: string[] } {
  const { base, minutesPerPage, days, range, choice } = input;
  const problems: string[] = [];
  if (!Number.isSafeInteger(base) || base < 2 || base > Number.MAX_SAFE_INTEGER - 2) problems.push(`Pages a day must be a whole number, 2 or more, not ${String(base)}.`);
  if (typeof minutesPerPage !== "number" || !Number.isFinite(minutesPerPage) || minutesPerPage <= 0) problems.push(`Minutes a page must be a number more than 0, not ${String(minutesPerPage)}.`);
  if (typeof days !== "number" || !Number.isSafeInteger(days) || days < 1) problems.push(`Days must be a whole number, 1 or more, not ${String(days)}.`);
  if (!isPaceRange(range)) problems.push("The pace range must be two even whole numbers, 2 or more, with the least first.");
  if (!isPaceChoice(choice)) problems.push(`The choice must be more, fewer or keep, not ${String(choice)}.`);
  if (problems.length > 0) return { ok: false, problems };

  const result = (pagesPerDay: number, outcome: PaceOutcome) => ({ ok: true as const, choice, from: base, pagesPerDay, minutesPerDay: pagesPerDay * minutesPerPage, outcome });

  if (choice === "more") return result(base + SHEET_PAGES, "more");
  if (choice === "fewer") return base - SHEET_PAGES >= 2 ? result(base - SHEET_PAGES, "fewer") : result(base, "at-least");
  const target = Math.ceil(DAY_MINUTES_LIMIT / minutesPerPage) - 1;
  const steps = Math.min(Math.floor((base - 2) / SHEET_PAGES), Math.max(0, Math.ceil((base - target) / SHEET_PAGES)));
  return result(base - steps * SHEET_PAGES, steps ? "shortened" : "kept");
}

/** The level config of the next book: the same config at the chosen pace. */
export function applyPaceChoice(config: LevelConfig, range: PaceRange, choice: PaceChoice): { ok: true; config: LevelConfig; pace: PaceResult } | { ok: false; problems: string[] } {
  const chosen = choosePace({ base: config.pagesPerDay, minutesPerPage: config.minutesPerPage, days: config.days ?? DEFAULT_DAYS, range, choice });
  if (!chosen.ok) return chosen;
  const pace: PaceResult = { choice: chosen.choice, from: chosen.from, pagesPerDay: chosen.pagesPerDay, minutesPerDay: chosen.minutesPerDay, outcome: chosen.outcome };
  return { ok: true, config: { ...config, pagesPerDay: pace.pagesPerDay }, pace };
}
