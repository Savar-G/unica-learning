import { MISCONCEPTIONS, givenQuestions, templateSkills, type MisconceptionId, type Question, type Route, type Stage3Route, type StoredTest } from "@/lib/assessment";
import {
  checkQuestionPackage,
  operationProblem,
  operationResult,
  operationText,
  sameValue,
  workedSteps,
  type AssessmentQuestionRef,
  type Difficulty,
  type Operation,
  type QuestionLookup,
  type QuestionPackage,
  type UnavailableReason,
  type WrongAnswer,
} from "@/lib/question-package";

interface Supported {
  kind: "add" | "subtract";
  standard: string;
  level: number;
  difficulty: Difficulty;
  steps: Partial<Record<MisconceptionId, string | null>>;
  easier: readonly [number, number][];
}

const SUPPORTED: Record<string, Supported> = {
  "2-add-2-digit": {
    kind: "add", standard: "2.4", level: 9, difficulty: 2,
    steps: { O3: "tens", operation: null },
    easier: [[26, 7], [38, 5], [17, 6], [45, 9]],
  },
  "2-subtract-2-digit": {
    kind: "subtract", standard: "2.4", level: 9, difficulty: 2,
    steps: { O1: "ones", "regroup-forget": "tens" },
    easier: [[42, 7], [53, 8], [31, 4], [64, 9]],
  },
};

export function templateSkillName(templateId: string): string | null {
  const text = templateSkills(templateId)[0]?.text;
  return text ? text.split(",")[0].trim() : null;
}

export const SUPPORTED_ASSESSMENT_TEMPLATES: readonly string[] = Object.keys(SUPPORTED);

const ones = ([a, b]: readonly [number, number]) => `${a % 10}-${b % 10}`;
const unavailable = (reason: UnavailableReason, detail: string): QuestionLookup => ({ status: "unavailable", reason, detail });

export function assessmentQuestionPackage(ref: AssessmentQuestionRef, question: Question): QuestionLookup {
  const known = SUPPORTED[question.templateId];
  if (!known) return unavailable("unsupported-template", `template ${question.templateId} has no question package`);

  const operands: [number, number] = [question.values.a, question.values.b];
  const operation: Operation = { kind: known.kind, operands };
  const problem = operationProblem(operation);
  if (problem) return unavailable("invalid-package", `the stored numbers: ${problem}`);
  const answer = operationResult(operation);
  if (!sameValue(answer, { type: "number", value: Number(question.answer) })) {
    return unavailable("invalid-package", `the stored answer ${question.answer} is not what ${operationText(operation)} gives`);
  }

  const wrongAnswers: WrongAnswer[] = [];
  for (const w of question.wrong) {
    const step = known.steps[w.misconception];
    if (step === undefined) return unavailable("invalid-package", `the wrong answer ${w.value} has a cause (${w.misconception}) this template does not expect`);
    wrongAnswers.push({ value: { type: "number", value: Number(w.value) }, cause: w.misconception, description: MISCONCEPTIONS[w.misconception].description, step });
  }

  const otherAnswer = (p: readonly [number, number]) => !sameValue(operationResult({ kind: known.kind, operands: [...p] }), answer);
  const pair = known.easier.find((p) => ones(p) !== ones(operands) && otherAnswer(p)) ?? known.easier.find(otherAnswer) ?? known.easier[0];
  const easier: Operation = { kind: known.kind, operands: [...pair] };
  const candidate: QuestionPackage = {
    id: `${ref.assessmentId}:${ref.questionId}`,
    ref,
    templateId: question.templateId,
    text: question.prompt,
    answer: { value: answer, accepted: [], unit: null },
    operation,
    steps: workedSteps(operation),
    skill: { standard: known.standard, skills: templateSkills(question.templateId).map((s) => s.id) },
    level: known.level,
    difficulty: known.difficulty,
    wrongAnswers,
    easierExample: { text: `${operationText(easier)} = ?`, operation: easier, answer: operationResult(easier), steps: workedSteps(easier) },
  };
  const check = checkQuestionPackage(candidate);
  return check.ok ? { status: "found", package: check.package } : unavailable("invalid-package", check.reason);
}

export interface AssessmentQuestionReader {
  question(ref: AssessmentQuestionRef): Promise<QuestionLookup>;
}

function givenQuestion(test: StoredTest, route: Route | null, stage3Route: Stage3Route | null | undefined, questionId: string): Question | undefined {
  return givenQuestions(test, route, stage3Route).find((q) => q.id === questionId);
}

export function lookupStoredQuestion(ref: AssessmentQuestionRef, row: { test: StoredTest; route: Route | null; stage3Route?: Stage3Route | null } | null): QuestionLookup {
  const question = row && givenQuestion(row.test, row.route, row.stage3Route, ref.questionId);
  return question ? assessmentQuestionPackage(ref, question) : { status: "not-found" };
}
