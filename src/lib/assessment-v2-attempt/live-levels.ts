import type { PlacementLevelRange } from "@/lib/assessment-v2";
import { V2_MIN_GRADE } from "./types";

const DEFAULT_LIVE_LEVELS = "3-6";

function readRange(value: string): PlacementLevelRange | null {
  const match = /^([1-9]\d?)-([1-9]\d?)$/.exec(value);
  if (!match) return null;
  const lower = Number(match[1]);
  const upper = Number(match[2]);
  return lower <= upper ? { lower, upper } : null;
}

/** The server setting for new attempts. The resolved range is stored with each attempt's rules. */
export function placementLiveLevels(value = process.env.ASSESSMENT_V2_LIVE_LEVELS): PlacementLevelRange | null {
  return readRange(value ?? DEFAULT_LIVE_LEVELS);
}

/**
 * Admission for new attempts. Opening placement levels above 8 does not by itself open new school grades, and no setting
 * opens a grade below V2_MIN_GRADE: Level 2 is a level a Grade 3 child can be placed in, not a grade that can start.
 */
export function placementLiveGrades(env: Readonly<Record<string, string | undefined>> = process.env): PlacementLevelRange | null {
  const levels = readRange(env.ASSESSMENT_V2_LIVE_LEVELS ?? DEFAULT_LIVE_LEVELS);
  const grades = readRange(env.ASSESSMENT_V2_LIVE_GRADES ?? "1-8");
  if (!levels || !grades) return null;
  const lower = Math.max(levels.lower, grades.lower, V2_MIN_GRADE);
  const upper = Math.min(levels.upper, grades.upper);
  return lower <= upper ? { lower, upper } : null;
}

export const levelVersionSuffix = ({ lower, upper }: PlacementLevelRange) => `/levels-${lower}-${upper}`;

/** School grades that can start a new assessment on the configured levels. */
export function gradeIsLive(grade: number, range: PlacementLevelRange): boolean {
  return grade >= range.lower && grade <= range.upper;
}

export const assessmentWaitlistPath = (grade: number) => `/start/test?waitlist-grade=${grade}`;

export const assessmentWaitlistMessage = (grade: number) =>
  `The assessment for Grade ${grade} isn't open yet. Join the waitlist and we'll let you know when it opens.`;

export function isCurrentPlacementRange(range: PlacementLevelRange | undefined): boolean {
  const current = placementLiveLevels();
  return !!range && !!current && range.lower === current.lower && range.upper === current.upper;
}
