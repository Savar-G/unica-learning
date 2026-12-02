// The parent's choice of pages a day for one child's next workbook (UNI-225): what the dashboard shows, from the child's
// last book and the saved choice. Pure, with no database. The rules of the pace are the planner's
// (src/lib/workbook-v2/assemble/pace-choice.ts), so the page promises what the next book will do.
import { DEFAULT_DAYS, WORKBOOK_1_PACES } from "@/lib/workbook-v2/assemble/level-config";
import { choosePace, DAY_MINUTES_LIMIT, isPaceChoice, PACE_CHOICES, PACE_RANGES, type PaceChoice, type PaceOutcome } from "@/lib/workbook-v2/assemble/pace-choice";

/** Exact `on` shows the choice to families and lets them save it. The wording in `child-pace-copy.ts` waits for Cedric's yes. */
export const paceChoiceOpen = (env: Record<string, string | undefined> = process.env) => env.PACE_CHOICE_ENABLED === "on";

/** The most that a request body for the save route may hold, in bytes. */
export const PACE_BODY_MAX = 256;

/**
 * A request body read as a choice and the number of the book the parent saw it for, or null. Only
 * `{ "choice": "more" | "fewer" | "keep", "book": 2 }` counts: the book lets the server refuse a choice that was made for
 * a book that has been planned since the page opened.
 */
export function cleanPaceBody(raw: unknown): { choice: PaceChoice; book: number } | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { choice, book, ...rest } = raw as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || !isPaceChoice(choice) || typeof book !== "number" || !Number.isSafeInteger(book) || book < 2) return null;
  return { choice, book };
}

export interface PaceInputs {
  /** The snapshot's level name of the child's last book, such as "5". */
  levelName: string;
  /** The highest number of a book that is planned or issued. The choice is for the book after it. */
  lastBook: number;
  /** Pages a day of that book. */
  lastPagesPerDay: number;
  /** The choice on the child's row, with the book it was made for. */
  saved: { choice: string | null; book: number | null };
}

export interface PaceOption {
  choice: PaceChoice;
  /** Pages a day of the next book if this is chosen. */
  pagesPerDay: number;
  /** The level's estimate of a day, in minutes. */
  minutesPerDay: number;
  /** The estimate is not under 25 minutes: the parent asked for more than a day of that length. */
  overLimit: boolean;
  outcome: PaceOutcome;
}

export interface PaceChoiceState {
  /** The number of the next book that is not planned yet. A choice takes effect from this one. */
  book: number;
  /** Pages a day of the book before it. */
  current: number;
  /** The saved choice for this book, or "keep" when there is none (or it was for another book). */
  selected: PaceChoice;
  /** Whether a parent has saved a choice for this book. */
  saved: boolean;
  options: Record<PaceChoice, PaceOption>;
}

/** Null when the child has no pace to move: a level with no confirmed pace or range, or a last book that is not whole sheets. */
export function paceChoiceState(inputs: PaceInputs): PaceChoiceState | null {
  const config = WORKBOOK_1_PACES.find((p) => p.names.includes(inputs.levelName))?.config;
  const range = PACE_RANGES.find((r) => r.names.includes(inputs.levelName))?.range;
  if (!config || !range || !Number.isSafeInteger(inputs.lastBook) || inputs.lastBook < 1) return null;
  const book = inputs.lastBook + 1;
  const options = {} as Record<PaceChoice, PaceOption>;
  for (const choice of PACE_CHOICES) {
    const out = choosePace({ base: inputs.lastPagesPerDay, minutesPerPage: config.minutesPerPage, days: DEFAULT_DAYS, range, choice });
    if (!out.ok) return null;
    options[choice] = { choice, pagesPerDay: out.pagesPerDay, minutesPerDay: out.minutesPerDay, overLimit: out.minutesPerDay >= DAY_MINUTES_LIMIT, outcome: out.outcome };
  }
  const isSaved = inputs.saved.book === book && isPaceChoice(inputs.saved.choice);
  return { book, current: inputs.lastPagesPerDay, selected: isSaved ? (inputs.saved.choice as PaceChoice) : "keep", saved: isSaved, options };
}

/**
 * The choice that the planner reads for the book it is about to plan: the saved one when it was made for this very book,
 * else "keep". A choice made for an earlier book never reaches a later one.
 */
export const savedChoiceFor = (row: { next_pace_choice: string | null; next_pace_book: number | null }, book: number): PaceChoice =>
  row.next_pace_book === book && isPaceChoice(row.next_pace_choice) ? row.next_pace_choice : "keep";
