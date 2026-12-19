import { DEFAULT_DAYS, type LevelConfig } from "./level-config";

export const PACE_CHOICES = ["more", "fewer", "keep"] as const;
export type PaceChoice = (typeof PACE_CHOICES)[number];

export const DAY_MINUTES_LIMIT = 25;
export const SHEET_PAGES = 2;
export interface PaceRange { min: number; max: number }
export interface PacePreference { choice: PaceChoice; range: PaceRange }

export const PACE_RANGES: readonly { names: readonly string[]; range: PaceRange }[] = [
  { names: ["1", "2", "3", "4", "5", "6"], range: { min: 8, max: 10 } },
  { names: ["7", "8", "9"], range: { min: 6, max: 8 } },
  { names: ["10", "11", "12", "Calc 1", "Calc 2"], range: { min: 4, max: 6 } },
];

export const isPaceChoice = (value: unknown): value is PaceChoice => typeof value === "string" && (PACE_CHOICES as readonly string[]).includes(value);

export type PaceOutcome = "more" | "fewer" | "kept" | "shortened" | "at-least";

export interface PaceResult {
  choice: PaceChoice;
  from: number;
  pagesPerDay: number;
  minutesPerDay: number;
  outcome: PaceOutcome;
}

export interface PaceInput {
  base: number;
  minutesPerPage: number;
  days: number;
  range: PaceRange;
  choice: PaceChoice;
}

const isEvenWhole = (n: unknown, min: number): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= min && n % 2 === 0;
export const isPaceRange = (range: PaceRange | undefined): range is PaceRange =>
  isEvenWhole(range?.min, 2) && isEvenWhole(range?.max, 2) && range.min <= range.max;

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

export function applyPaceChoice(config: LevelConfig, range: PaceRange, choice: PaceChoice): { ok: true; config: LevelConfig; pace: PaceResult } | { ok: false; problems: string[] } {
  const chosen = choosePace({ base: config.pagesPerDay, minutesPerPage: config.minutesPerPage, days: config.days ?? DEFAULT_DAYS, range, choice });
  if (!chosen.ok) return chosen;
  const pace: PaceResult = { choice: chosen.choice, from: chosen.from, pagesPerDay: chosen.pagesPerDay, minutesPerDay: chosen.minutesPerDay, outcome: chosen.outcome };
  return { ok: true, config: { ...config, pagesPerDay: pace.pagesPerDay }, pace };
}
