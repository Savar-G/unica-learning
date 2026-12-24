import type { Grade, ReportedStrand, Strand } from "./types";

export const UNKNOWN_RESPONSE = "I don't know yet";

export type GradeBandId = "1-2" | "3-5" | "6-7";

export interface GradeBand {
  id: GradeBandId;
  grades: readonly Grade[];
  length: number;
  stage1: number;
  stage3: number;
  whiteboardRequired: number;
  whiteboardTyping: boolean;
  strands: readonly ReportedStrand[];
}

export const GRADE_BANDS: Record<GradeBandId, GradeBand> = {
  "1-2": { id: "1-2", grades: [0, 1, 2], length: 24, stage1: 12, stage3: 6, whiteboardRequired: 5, whiteboardTyping: false, strands: ["number", "algebra", "shapes"] },
  "3-5": { id: "3-5", grades: [3, 4, 5], length: 36, stage1: 18, stage3: 8, whiteboardRequired: 7, whiteboardTyping: true, strands: ["number", "fractions", "algebra", "shapes"] },
  "6-7": { id: "6-7", grades: [6, 7, 8, 9, 10, 11, 12], length: 42, stage1: 21, stage3: 8, whiteboardRequired: 10, whiteboardTyping: true, strands: ["number", "fractions", "algebra", "shapes"] },
};

export function bandFor(grade: Grade): GradeBand {
  const band = Object.values(GRADE_BANDS).find((b) => b.grades.includes(grade));
  if (!band) throw new Error(`No grade band for grade ${grade}`);
  return band;
}

// External (IEEE 754): integer percentages avoid floating-point boundary drift (e.g., 0.7 * 3 !== 2.1).

export const ROUTE_UP_PERCENT = 80;
export const ROUTE_DOWN_BELOW_PERCENT = 40;

export const STAGE3_UP_PERCENT = 80;
export const STAGE3_DOWN_BELOW_PERCENT = 70;

export const WORKING_LEVEL_PERCENT = 70;

export const AREA_MINIMUM_ANSWERS = 4;

export const STRAND_MINIMUM_QUESTIONS = 6;

export const STRAND_SECURE_PERCENT = 80;
export const STRAND_DEVELOPING_PERCENT = 50;

export const atLeast = (correct: number, total: number, percent: number) => total > 0 && correct * 100 >= percent * total;

export const REPORTED_STRAND: Record<Strand, ReportedStrand> = {
  N: "number",
  O: "number",
  F: "fractions",
  A: "algebra",
  MG: "shapes",
  DP: "shapes",
};

export const REPORTED_STRAND_NAMES: Record<ReportedStrand, string> = {
  number: "Number and operations",
  fractions: "Fractions and decimals",
  algebra: "Patterns and algebra",
  shapes: "Shapes, measurement and data",
};

export const COMPARISON_BANDS_FROM = 100;
export const COMPARISON_PERCENTILE_FROM = 400;

export const REPORT_WORK_MAX = 3;

export const RESPONSE_MAX = 80;

export const QUESTION_TIME_CAP_MS = 60 * 60_000;

export const ADAPTIVE_QUESTION_LIMIT = 72;

export const UNKNOWN_WAIT_MS = 15_000;
