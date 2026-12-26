import "server-only";
import {
  MISCONCEPTIONS,
  everyQuestion,
  isGrade,
  reportFindings,
  storedProfile,
  storedReportModel,
  type AttemptStatus,
  type Grade,
  type HelpAnswer,
  type MisconceptionId,
  type Placement,
  type ProfileAnswer,
  type Province,
  type ReportModel,
  type ShownWork,
  type StoredTest,
} from "@/lib/assessment";
import type { ReportComparisonInput } from "@/lib/assessment/comparison";
import type { ReportView } from "@/lib/report-view";
import { familyZone } from "@/lib/family-time";
import type { ReviewPiece } from "@/lib/work-review";

export interface ReportRecord {
  id: string;
  assessmentId: string;
  childId: string;
  model: ReportModel;
  questions: number;
  minutes: number;
  assessment: { completedAt: string; province: Province } | null;
  child: { firstName: string } | null;
  postal?: string | null;
  familyProvince?: string | null;
  familyCountry?: string | null;
  familySubdivision?: string | null;
  timeZone?: string | null;
}

export interface AssessmentRecord {
  id: string;
  parentId: string;
  childId: string;
  status: AttemptStatus;
  grade: Grade;
  province: Province;
  completedAt: string | null;
  placement: Placement | null;
  help: HelpAnswer | null;
  test: StoredTest;
}

export interface StoredAnswer {
  position: number;
  questionId: string;
  response: string;
  correct: boolean;
  misconception: string | null;
  timeMs: number;
  workRequired: boolean;
  workPath: string | null;
  workText: string | null;
  readAloud: number | null;
  away: { count: number; ms: number } | null;
}

export interface ReportReader {
  report(id: string): Promise<ReportRecord | null>;
  assessment(id: string): Promise<AssessmentRecord | null>;
  answers(assessmentId: string): Promise<StoredAnswer[]>;
  sign(paths: string[]): Promise<Record<string, string>>;
  profile(assessmentId: string): Promise<unknown>;
}

export interface FinishedAssessment {
  id: string;
  parentId: string;
  childId: string;
  grade: Grade;
  province: Province;
  completedAt: string;
  placement: Placement;
  help: HelpAnswer | null;
}

export interface ReportInputs {
  assessment: FinishedAssessment;
  shownWork: ShownWork[];
  reviewPieces(): ReviewPiece[];
  profileAnswers(): ProfileAnswer[];
  comparison(): Promise<ReportComparisonInput>;
  questions: number;
  minutes: number;
}

export type ComparisonRead = (assessmentId: string) => Promise<ReportComparisonInput>;

export async function loadReportInputs(reader: ReportReader, assessmentId: string, comparison: ComparisonRead): Promise<ReportInputs | null> {
  const a = await reader.assessment(assessmentId);
  if (!a || a.status !== "completed" || !a.completedAt || !a.placement) return null;
  const answers = await reader.answers(a.id);
  const questions = new Map(everyQuestion(a.test).map((q) => [q.id, q]));
  const workbookQuestionIds = new Set(a.test.adaptive?.blocks.flatMap((block) =>
    block.purpose === "workbook-placement" ? block.questions.map((question) => question.id) : [],
  ));
  const scored = answers.filter((x) => !workbookQuestionIds.has(x.questionId));
  const withWork = scored.filter((x) => x.workPath !== null || x.workText !== null);
  return {
    assessment: {
      id: a.id,
      parentId: a.parentId,
      childId: a.childId,
      grade: a.grade,
      province: a.province,
      completedAt: a.completedAt,
      placement: a.placement,
      help: a.help,
    },
    shownWork: withWork.map((x) => ({
      questionId: x.questionId,
      prompt: questions.get(x.questionId)?.prompt ?? "",
      correct: x.correct,
      required: x.workRequired,
      image: x.workPath,
      text: x.workText,
    })),
    reviewPieces: () => withWork.flatMap((x) => {
      const q = questions.get(x.questionId);
      if (!q) return [];
      const misconception = x.misconception ? (MISCONCEPTIONS[x.misconception as MisconceptionId]?.description ?? null) : null;
      return [{
        questionId: x.questionId,
        prompt: q.prompt,
        answer: x.response,
        rightAnswer: q.answer,
        correct: x.correct,
        level: q.level,
        required: x.workRequired,
        misconception,
        image: x.workPath,
        text: x.workText,
      }];
    }),
    profileAnswers: () => answers.flatMap((x): ProfileAnswer[] => {
      const q = questions.get(x.questionId);
      if (!q) return [];
      return [{
        question: q,
        response: x.response,
        correct: x.correct,
        misconception: x.misconception,
        timeMs: x.timeMs,
        work: { required: x.workRequired, drawing: x.workPath !== null, typed: x.workText !== null },
        readAloud: x.readAloud,
        away: x.away,
      }];
    }),
    comparison: () => comparison(a.id),
    questions: scored.length,
    minutes: Math.max(1, Math.round(scored.reduce((ms, x) => ms + x.timeMs, 0) / 60_000)),
  };
}

export interface LoadedReport {
  view: ReportView;
  childId: string;
  assessmentId: string;
}

async function findingsOf(reader: ReportReader, row: ReportRecord, model: ReportModel) {
  if (model.level.working === null) return { findings: null, book: null };
  const assessmentId = row.assessmentId;
  try {
    const profile = storedProfile(await reader.profile(assessmentId));
    if (!profile) return { findings: null, book: null };
    const grade = model.level.grade;
    const book = !model.workbookStart && model.callToAction === "card" && row.assessment && isGrade(grade)
      ? (await import("@/lib/report-book-one-v1")).bookOne({ profile, grade, assessmentId, completedAt: row.assessment.completedAt, minutes: row.minutes, howWeHelp: model.howWeHelp })
      : null;
    return { findings: reportFindings(profile), book };
  } catch (e) {
    console.error("[report] learner profile load failed", assessmentId, e instanceof Error ? e.message : String(e));
    return { findings: null, book: null };
  }
}

export async function loadReportView(reader: ReportReader, id: string): Promise<LoadedReport | null> {
  const row = await reader.report(id);
  if (!row?.assessment || !row.child) return null;
  const model = storedReportModel(row.model);
  const paths = (model.work ?? []).flatMap((w) => (w.image ? [w.image] : []));
  const [workImages, { findings, book }] = await Promise.all([reader.sign(paths), findingsOf(reader, row, model)]);
  return {
    childId: row.childId,
    assessmentId: row.assessmentId,
    view: {
      id: row.id,
      childName: row.child.firstName,
      province: row.assessment.province,
      timeZone: familyZone({ timeZone: row.timeZone, postal: row.postal, country: row.familyCountry, subdivision: row.familySubdivision, province: row.familyProvince }),
      completedAt: row.assessment.completedAt,
      questions: row.questions,
      minutes: row.minutes,
      model,
      workImages,
      findings,
      bookOne: book,
    },
  };
}
