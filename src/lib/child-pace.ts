import { DEFAULT_DAYS, WORKBOOK_1_PACES } from "@/lib/workbook-v2/assemble/level-config";
import { choosePace, DAY_MINUTES_LIMIT, isPaceChoice, PACE_CHOICES, PACE_RANGES, type PaceChoice, type PaceOutcome } from "@/lib/workbook-v2/assemble/pace-choice";

export const paceChoiceOpen = (env: Record<string, string | undefined> = process.env) => env.PACE_CHOICE_ENABLED === "on";

export const PACE_BODY_MAX = 256;

export function cleanPaceBody(raw: unknown): { choice: PaceChoice; book: number } | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { choice, book, ...rest } = raw as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || !isPaceChoice(choice) || typeof book !== "number" || !Number.isSafeInteger(book) || book < 2) return null;
  return { choice, book };
}

export interface PaceInputs {
  levelName: string;
  lastBook: number;
  lastPagesPerDay: number;
  saved: { choice: string | null; book: number | null };
}

export interface PaceOption {
  choice: PaceChoice;
  pagesPerDay: number;
  minutesPerDay: number;
  overLimit: boolean;
  outcome: PaceOutcome;
}

export interface PaceChoiceState {
  book: number;
  current: number;
  selected: PaceChoice;
  saved: boolean;
  options: Record<PaceChoice, PaceOption>;
}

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

export const savedChoiceFor = (row: { next_pace_choice: string | null; next_pace_book: number | null }, book: number): PaceChoice =>
  row.next_pace_book === book && isPaceChoice(row.next_pace_choice) ? row.next_pace_choice : "keep";
