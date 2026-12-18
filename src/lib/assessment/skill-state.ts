import { STRAND_SECURE_PERCENT, atLeast } from "./constants";
import { strandCertainty, strandStatus } from "./certainty";
import { BC_SKILL_MAP } from "./skill-map";
import type { Grade } from "./types";

export type SkillState = "mastered" | "working_on" | "needs_review" | "not_started";

export type SkillStateReason =
  | "failed_review"
  | "secure_on_test"
  | "held_on_review"
  | "in_workbook"
  | "needs_attention_on_test"
  | "above_school_grade"
  | "early_sign_on_test"
  | "developing_on_test"
  | "no_evidence";

export type SkillEvidence = "test" | "pages" | "workbook" | "none";

export interface SkillTestResult {
  standard: string;
  correct: number;
  total: number;
  at: string;
  unreliable: boolean;
}

export interface SkillMark {
  standard: string;
  right: boolean;
  review: boolean;
  at: string;
}

export interface SkillStateInput {
  schoolGrade: Grade;
  tests: readonly SkillTestResult[];
  workbookStandards: readonly string[];
  marks: readonly SkillMark[];
}

export interface StandardSkillState {
  standard: string;
  state: SkillState;
  reason: SkillStateReason;
  evidence: SkillEvidence;
  evidenceAt: string | null;
}

export type RecordedSkillState = Pick<StandardSkillState, "standard" | "state">;

export const PAGE_MASTERY_MIN_RESULTS = 5;

export const TEST_MASTERY_MIN_ANSWERS = 2;

const EVIDENCE: Record<SkillStateReason, SkillEvidence> = {
  failed_review: "pages",
  secure_on_test: "test",
  held_on_review: "pages",
  in_workbook: "workbook",
  needs_attention_on_test: "test",
  above_school_grade: "test",
  early_sign_on_test: "test",
  developing_on_test: "test",
  no_evidence: "none",
};

const newestFirst = (a: SkillTestResult, b: SkillTestResult) => Date.parse(b.at) - Date.parse(a.at) || b.total - a.total || a.correct - b.correct;

function testResultOf(results: readonly SkillTestResult[]): SkillTestResult | null {
  const newest = results.filter((r) => r.total > 0).sort(newestFirst);
  return newest.find((r) => strandCertainty(r.correct, r.total) === "clear") ?? newest[0] ?? null;
}

const allRight = (r: SkillTestResult): boolean => r.total >= TEST_MASTERY_MIN_ANSWERS && r.correct === r.total;

type Mastery =
  | { kind: "mastered"; reason: "secure_on_test" | "held_on_review"; at: number }
  | { kind: "failed"; evidence: "test" | "pages"; at: number }
  | null;

function evidenceTimes(tests: readonly SkillTestResult[], marks: readonly SkillMark[]): number[] {
  return [...new Set([...tests.filter((t) => t.total > 0), ...marks].map((e) => Date.parse(e.at)))].sort((a, b) => a - b);
}

function masteryOf(tests: readonly SkillTestResult[], marks: readonly SkillMark[]): Mastery {
  let result: Mastery = null;
  let right = 0;
  let total = 0;
  for (const time of evidenceTimes(tests, marks)) {
    const groupTests = tests.filter((t) => t.total > 0 && Date.parse(t.at) === time);
    const groupMarks = marks.filter((m) => Date.parse(m.at) === time);
    const wrongTest = groupTests.some((t) => t.correct < t.total);
    const wrongMark = groupMarks.some((m) => !m.right);
    const mastered = result?.kind === "mastered";
    const pagesReady = total >= PAGE_MASTERY_MIN_RESULTS && atLeast(right, total, STRAND_SECURE_PERCENT);
    if (!wrongTest && groupTests.some(allRight)) result = { kind: "mastered", reason: "secure_on_test", at: time };
    else if (mastered && (wrongTest || wrongMark)) result = { kind: "failed", evidence: wrongTest ? "test" : "pages", at: time };
    else if (!mastered && !wrongTest && !wrongMark && pagesReady && groupMarks.some((m) => m.review && m.right)) result = { kind: "mastered", reason: "held_on_review", at: time };
    total += groupMarks.length;
    right += groupMarks.filter((m) => m.right).length;
  }
  return result;
}

type Verdict = Omit<StandardSkillState, "standard">;

function stateOf(grade: number, schoolGrade: Grade, tests: readonly SkillTestResult[], inWorkbook: boolean, marks: readonly SkillMark[]): Verdict {
  const verdict = (state: SkillState, reason: SkillStateReason, at: string | number | null = null): Verdict => ({
    state, reason, evidence: EVIDENCE[reason], evidenceAt: at === null ? null : new Date(at).toISOString(),
  });
  const mastery = masteryOf(tests, marks);
  if (mastery?.kind === "failed") {
    if (grade <= schoolGrade) return { ...verdict("needs_review", "failed_review", mastery.at), evidence: mastery.evidence };
    return inWorkbook ? verdict("working_on", "in_workbook") : { ...verdict("not_started", "above_school_grade", mastery.at), evidence: mastery.evidence };
  }
  if (mastery) return verdict("mastered", mastery.reason, mastery.at);
  if (inWorkbook) return verdict("working_on", "in_workbook");
  const test = testResultOf(tests);
  if (!test) return verdict("not_started", "no_evidence");
  if (strandCertainty(test.correct, test.total) === "early-sign") return verdict("not_started", "early_sign_on_test", test.at);
  const status = strandStatus(test.correct, test.total);
  if (status === "developing") return verdict("not_started", "developing_on_test", test.at);
  if (status === "secure") return verdict("not_started", "secure_on_test", test.at);
  return grade > schoolGrade ? verdict("not_started", "above_school_grade", test.at) : verdict("needs_review", "needs_attention_on_test", test.at);
}

export function skillStates({ schoolGrade, tests, workbookStandards, marks }: SkillStateInput): StandardSkillState[] {
  const inWorkbook = new Set(workbookStandards);
  const counted = tests.filter((t) => !t.unreliable);
  return BC_SKILL_MAP.standards.map(({ code, grade }) => {
    return { standard: code, ...stateOf(grade, schoolGrade, counted.filter((t) => t.standard === code), inWorkbook.has(code), marks.filter((m) => m.standard === code)) };
  });
}

export function skillStateChanges(input: SkillStateInput, recorded: readonly RecordedSkillState[]): StandardSkillState[] {
  const last = new Map(recorded.map((r) => [r.standard, r.state]));
  return skillStates(input).filter((s) => s.state !== (last.get(s.standard) ?? "not_started"));
}
