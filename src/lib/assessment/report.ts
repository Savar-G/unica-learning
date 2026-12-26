import { statusFor } from "@/lib/signup";
import { REPORT_WORK_MAX, REPORTED_STRAND_NAMES } from "./constants";
import { comparisonFor, type Comparison, type ReportComparisonInput } from "./comparison";
export type { Comparison } from "./comparison";
import { factsReport, type ReportFacts } from "./facts";
import { helpLikely } from "./flags";
import { checkReportText, parentTextProblem } from "./ai-checks";
import { storedLevelCertainty, type Certainty } from "./certainty";
import { testedGrade } from "./grades";
import type { Grade, Level, Placement, Province, StrandResult } from "./types";

export interface WorkReview {
  questionId: string;
  errorType: string;
  kind: "slip" | "misunderstanding" | "none";
  comment: string;
  confidence: "high" | "low";
}

export interface ShownWork {
  questionId: string;
  prompt: string;
  correct: boolean;
  required: boolean;
  image: string | null;
  text: string | null;
}

export interface ReportContext {
  comparison?: ReportComparisonInput;
  workReviews: WorkReview[];
  shownWork?: ShownWork[];
  reportText?: string | null;
}

export type ReportWork = Omit<ShownWork, "required"> & { comment: string | null };

export interface FsaLine {
  grade: 4 | 7;
  schoolYear: string;
  percent: number;
  text: string;
  source: { name: string; url: string };
}

export interface ReportModel {
  level: { working: Level | null; adaptiveVersion?: 2; mastered?: boolean; grade: Grade; testedTo?: Level; atCeiling: boolean; confidence: Placement["confidence"]; certainty?: Certainty };
  strands: (StrandResult & { name: string })[];
  comparison: Comparison;
  fsa: FsaLine | null;
  howWeHelp: "behind" | "on-grade" | "ahead";
  callToAction: "card" | "waitlist";
  workbookStart?: Placement["workbookStart"];
  work: ReportWork[];
  facts: ReportFacts | null;
  helpWarning?: boolean;
  reliability?: { veryFast: number; answers: number };
  leftOut?: number;
  summary?: string;
}

const FSA_SOURCE = {
  name: "BC Ministry of Education and Child Care, Foundation Skills Assessment open data, 2025/26",
  url: "https://catalogue.data.gov.bc.ca/dataset/5554165d-e365-422f-bf85-4f6e4c9167dc",
};
const FSA_PERCENT: Record<4 | 7, number> = { 4: 66.5, 7: 59.2 };

function fsaLine(grade: Grade, province: Province): FsaLine | null {
  if (province !== "BC" || (grade !== 4 && grade !== 7)) return null;
  const percent = FSA_PERCENT[grade];
  return {
    grade,
    schoolYear: "2025/26",
    percent,
    text: `In fall 2025, ${percent}% of BC grade ${grade} students who wrote the Foundation Skills Assessment were On Track or Extending in numeracy. The FSA is a different test from this one.`,
    source: FSA_SOURCE,
  };
}

function workFor({ shownWork = [], workReviews }: ReportContext): ReportWork[] {
  const sure = new Map(workReviews.filter((r) => r.confidence === "high").map((r) => [r.questionId, r.comment]));
  const rank = (w: ShownWork) => (w.required ? 0 : 2) + (sure.has(w.questionId) ? 0 : 1);
  return shownWork
    .map((w, index) => ({ w, index }))
    .sort((a, b) => rank(a.w) - rank(b.w) || a.index - b.index)
    .slice(0, REPORT_WORK_MAX)
    .sort((a, b) => a.index - b.index)
    .map(({ w: { questionId, prompt, correct, image, text } }) => ({ questionId, prompt, correct, image, text, comment: sure.get(questionId) ?? null }));
}

export function reportCallsUnreliable(model: { reliability?: unknown }): boolean {
  return model.reliability !== undefined && model.reliability !== null;
}

export function reportModel(placement: Placement, context: ReportContext): ReportModel {
  const { workingLevel, grade } = placement;
  const tested = testedGrade(grade, placement.levels);
  const model: ReportModel = {
    level: {
      working: workingLevel,
      ...(placement.adaptiveVersion === 2 && { adaptiveVersion: 2, mastered: placement.mastered }),
      grade,
      testedTo: tested,
      atCeiling: placement.atCeiling,
      confidence: placement.confidence,
      ...(placement.levelCertainty ? { certainty: storedLevelCertainty({ confidence: placement.confidence, certainty: placement.levelCertainty }) } : {}),
    },
    strands: (workingLevel === null ? [] : placement.strands).map((s) => ({ ...s, name: REPORTED_STRAND_NAMES[s.strand] })),
    comparison: workingLevel !== null && context.comparison ? comparisonFor(context.comparison) : { stage: "scale" },
    fsa: workingLevel === null ? null : fsaLine(grade, placement.province),
    howWeHelp: workingLevel === null || workingLevel === tested ? "on-grade" : workingLevel < tested ? "behind" : "ahead",
    callToAction: statusFor(placement.province) === "reserved" ? "card" : "waitlist",
    ...(workingLevel !== null && placement.workbookStart && { workbookStart: placement.workbookStart }),
    work: workingLevel === null ? [] : workFor(context),
    facts: workingLevel !== null && placement.facts ? factsReport(placement.facts) : null,
    helpWarning: helpLikely(placement.flags),
    ...(placement.pace?.unreliable ? { reliability: { veryFast: placement.pace.veryFast, answers: placement.pace.answers } } : {}),
    ...(placement.pace?.leftOut.length ? { leftOut: placement.pace.leftOut.length } : {}),
  };
  if (workingLevel === null || !context.reportText) return model;
  const check = checkReportText(model, context.reportText);
  return check.ok ? { ...model, summary: check.text } : model;
}

export function storedReportModel(model: ReportModel): ReportModel {
  const { summary, ...rest } = model;
  const { level } = model;
  const certainty = level.adaptiveVersion === 2 && level.certainty
    ? (level.mastered && level.atCeiling && level.confidence === "normal" ? "clear" : "early-sign")
    : storedLevelCertainty(level);
  const keep = summary !== undefined && !parentTextProblem(summary, level.grade, "summary");
  return { ...rest, level: { ...level, ...(certainty ? { certainty } : {}) }, ...(keep ? { summary } : {}) };
}
