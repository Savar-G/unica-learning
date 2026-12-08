// Turns a placement into everything the report shows. The report page and the email both use this model.
// Honesty rule (DESIGN.md, D-084): every number here is measured or carries its source.
import { statusFor } from "@/lib/signup";
import { REPORT_WORK_MAX, REPORTED_STRAND_NAMES } from "./constants";
import { comparisonFor, type Comparison, type ComparisonInput } from "./comparison";
export type { Comparison } from "./comparison";
import { factsReport, type ReportFacts } from "./facts";
import { helpLikely } from "./flags";
import { checkReportText, parentTextProblem } from "./ai-checks";
import { storedLevelCertainty, type Certainty } from "./certainty";
import { testedGrade } from "./grades";
import type { Grade, Level, Placement, Province, StrandResult } from "./types";

/** One AI review of a child's shown work (#68). Built by workReview, which decides the confidence. */
export interface WorkReview {
  questionId: string;
  errorType: string;
  /** "none" when the work shows no error (a right answer). */
  kind: "slip" | "misunderstanding" | "none";
  comment: string;
  /** "high": the report may show the comment. "low": the report shows the work alone. */
  confidence: "high" | "low";
}

/** One answer with work on the whiteboard (#67), as the report job finds it in the stored answers. */
export interface ShownWork {
  questionId: string;
  prompt: string;
  correct: boolean;
  /** True on a show-your-work question (Question.showWork). */
  required: boolean;
  /** The stored drawing (a PNG in private storage), or null when the child only typed. */
  image: string | null;
  /** The typed working, or null when the child only drew. */
  text: string | null;
}

export interface ReportContext {
  /** The server-only source rows. Only the comparison summary reaches the report model. */
  comparison?: ComparisonInput;
  workReviews: WorkReview[];
  /** Every answer with work on the whiteboard, in test order (#67). None when left out. */
  shownWork?: ShownWork[];
  /**
   * #68: the report text the AI wrote from the model built without it (the same placement and context). Kept as the
   * summary only when it passes checkReportText; otherwise the report keeps only its plain sentences.
   */
  reportText?: string | null;
}

/** One piece of the child's work on the report: the question, right or not, the work, and a comment only when sure. */
export type ReportWork = Omit<ShownWork, "required"> & { comment: string | null };

export interface FsaLine {
  grade: 4 | 7;
  schoolYear: string;
  /** Share of BC students with a result who were On Track or Extending in numeracy. */
  percent: number;
  text: string;
  source: { name: string; url: string };
}

export interface ReportModel {
  /** `certainty` (#189): how sure the working level is. Absent in reports from placements stored before #189. */
  /**
   * `testedTo` (D-158): the grade the test measured up to, which the level is compared with: the school grade, or grade
   * 8 for a Grade 9 test from before D-158. Absent in reports made before D-158 (comparedGrade in grades.ts).
   */
  level: { working: Level | null; adaptiveVersion?: 2; mastered?: boolean; grade: Grade; testedTo?: Level; atCeiling: boolean; confidence: Placement["confidence"]; certainty?: Certainty };
  /** Each area; its `certainty` (#189) is absent in reports from placements stored before #189. */
  strands: (StrandResult & { name: string })[];
  comparison: Comparison;
  fsa: FsaLine | null;
  /** Against the school grade; for a Grade 9 test from before D-158, against grade 8, the highest level it checked. */
  howWeHelp: "behind" | "on-grade" | "ahead";
  callToAction: "card" | "waitlist";
  /** The v2 workbook starting point, when the assessment recorded one. */
  workbookStart?: Placement["workbookStart"];
  /**
   * Up to REPORT_WORK_MAX pieces of shown work (#67, D-087), in test order: show-your-work questions first, and among
   * them those with a sure comment; optional work fills up. Each shows its work; the comment only when the review is sure.
   */
  work: ReportWork[];
  /** Number facts (#70): accuracy beside speed, never speed alone. Null when the child had no facts section. */
  facts: ReportFacts | null;
  /**
   * #71: help is likely, so the report says the level may be too high and suggests a retake. Only this yes or no
   * reaches the parent; the flags behind it stay with Savar. Absent in reports stored before #71: read it as false.
   */
  helpWarning?: boolean;
  /**
   * #189: more than UNRELIABLE_FAST_PERCENT of the answers were very fast, so the result may not be reliable and the
   * report offers a new test at once. Absent when the pace was fine, and in reports stored before #189.
   */
  reliability?: { veryFast: number; answers: number };
  /** #189: very fast wrong answers in a run, left out of the score. Absent when there were none, and before #189. */
  leftOut?: number;
  /**
   * #68: a short paragraph the AI wrote from this model, shown under the verdict. "{name}" stands for the child's first
   * name (REPORT_TEXT_NAME), so neither the stored model nor the AI holds the name. Absent when the AI is off or failed,
   * or when its text broke a rule of checkReportText: then the report has only its plain sentences.
   */
  summary?: string;
}

// BC FSA numeracy, 2025/26, all BC-resident students with a result (research: diagnostics-length-formats.md, section 5.2).
// Check these figures against the dataset before launch (#54).
const FSA_SOURCE = {
  name: "BC Ministry of Education and Child Care, Foundation Skills Assessment open data, 2025/26",
  url: "https://catalogue.data.gov.bc.ca/dataset/5554165d-e365-422f-bf85-4f6e4c9167dc",
};
const FSA_PERCENT: Record<4 | 7, number> = { 4: 66.5, 7: 59.2 };

// BC families only, grades 4 and 7 (D-087). "Another province" is scored against BC but is not a BC family.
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

/**
 * The report calls its test unreliable: the stored report has the reliability note (#189). The one read of that fact: a
 * rescore can change the test's pace flag, but not the report the parent reads. A JSON read of a missing key gives null.
 */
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
    // Card for the curricula we make books for today (D-053); every other province joins the waitlist.
    callToAction: statusFor(placement.province) === "reserved" ? "card" : "waitlist",
    ...(workingLevel !== null && placement.workbookStart && { workbookStart: placement.workbookStart }),
    work: workingLevel === null ? [] : workFor(context),
    // Older placements were stored before the facts section existed and have no facts field.
    facts: workingLevel !== null && placement.facts ? factsReport(placement.facts) : null,
    helpWarning: helpLikely(placement.flags),
    ...(placement.pace?.unreliable ? { reliability: { veryFast: placement.pace.veryFast, answers: placement.pace.answers } } : {}),
    ...(placement.pace?.leftOut.length ? { leftOut: placement.pace.leftOut.length } : {}),
  };
  if (workingLevel === null || !context.reportText) return model;
  const check = checkReportText(model, context.reportText);
  return check.ok ? { ...model, summary: check.text } : model;
}

/**
 * Apply current display rules to stored reports. Estimates are early signs (#242), and adaptive v2 results are clear
 * only after a pass at the test ceiling. The page, admin view and email use this model through loadReportView.
 * Summaries that fail the current copy rules are omitted.
 */
export function storedReportModel(model: ReportModel): ReportModel {
  const { summary, ...rest } = model;
  const { level } = model;
  const certainty = level.adaptiveVersion === 2 && level.certainty
    ? (level.mastered && level.atCeiling && level.confidence === "normal" ? "clear" : "early-sign")
    : storedLevelCertainty(level);
  const keep = summary !== undefined && !parentTextProblem(summary, level.grade, "summary");
  return { ...rest, level: { ...level, ...(certainty ? { certainty } : {}) }, ...(keep ? { summary } : {}) };
}
