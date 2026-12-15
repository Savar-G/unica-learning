import type { PlacementLevelRange } from "@/lib/assessment-v2";

/** The server setting for new attempts. The resolved range is stored with each attempt's rules. */
export function placementLiveLevels(value = process.env.ASSESSMENT_V2_LIVE_LEVELS): PlacementLevelRange | null {
  const match = /^([1-9]\d?)-([1-9]\d?)$/.exec(value ?? "3-6");
  if (!match) return null;
  const lower = Number(match[1]);
  const upper = Number(match[2]);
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
