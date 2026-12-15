// What the tutor core's math-truth review reads for one sentence (two-layer true math): code's facts of the question and
// of the child's turn, the last turns, and whether the sentence only agrees with a fact the child stated. The child's
// name never reaches the review model.
import type { OperationPackage } from "@/lib/question-package";
import { MATH_REVIEW_PROMPT_VERSION, type MathReviewInput } from "./math-review";
import { reviewStart, reviewSteps } from "./math-review-steps";
import { answerCandidateIn, childAnswerOf, childTurnFacts, hideName, type Session } from "./session";
import { agreementClause, isTutorQuestion, stepFacts, tutorKind } from "./tutor";

/** The last turns of the call the math-truth review reads. */
const MATH_REVIEW_TURNS = 4;
/**
 * What the math-truth review reads for one tutor sentence now (two-layer true math): the sentence, the message before it,
 * code's facts of the question and of the child's turn, and the last turns. The child's name never reaches the review
 * model. Built only from the question, the child's turn and the turns before it, so the stream and the whole-message
 * check build the same input.
 */
export function mathReviewInput(s: Session, sentence: string, before: readonly string[] = []): MathReviewInput {
  const hide = (text: string) => hideName(text, s.variety.name);
  const pkg = s.package && isTutorQuestion(s.package) ? s.package : null;
  const answer = pkg ? ((pkg.answer.value as { value?: unknown }).value as number | string | undefined) ?? null : null;
  const childAnswer = pkg ? childAnswerOf(s, hide) : null;
  return {
    promptVersion: MATH_REVIEW_PROMPT_VERSION,
    sentence: hide(sentence),
    before: before.map(hide),
    question: pkg ? hide(pkg.text) : "",
    // The step facts and their word results hide the name too: a story's person can be the child's name (pre-launch
    // check 2: "so Mia is not right").
    steps: pkg ? stepFacts(pkg).map((st) => ({ work: hide(st.work), result: typeof st.result === "string" ? hide(st.result) : st.result })) : [],
    // Version 3: code's facts per step and the state after each one, and the numbers in places before any work.
    stepStates: pkg ? stepStatesOf(pkg, hide) : [],
    start: pkg ? reviewStart(pkg) : null,
    workValues: pkg ? tutorKind(pkg).workValues(pkg) : [],
    answer: typeof answer === "number" ? answer : typeof answer === "string" ? hide(answer) : null,
    childTurn: s.turn ? hide(s.turn.text) : null,
    childFacts: pkg ? childTurnFacts(s, childAnswer).map(hide) : [],
    transcript: s.turns.slice(-MATH_REVIEW_TURNS).map((t) => ({ speaker: t.speaker, text: hide(t.text) })),
    lastTurns: lastTwoTurns(s, hide),
    easierExample: pkg ? easierFacts(pkg, hide) : null,
    childAnswer,
    ...(pkg && agreesWithFact(s, sentence) ? { agreement: true as const } : {}),
  };
}

/**
 * #1072 (2026-11-15): a sentence of Maya's whose judgment word agrees with a fact the child stated, not with an answer:
 * the judgment word is attached to a clause (agreementClause: "You're right, 3 ones is too small to take 4 away.") and
 * the child's turn holds no answer candidate ("I don't get 3 minus 4"). Such a sentence still goes to the math review,
 * which reads it as an agreement with the child's words: only "true" lets it be said. Any other judgment is a verdict.
 */
export function agreesWithFact(s: Session, sentence: string): boolean {
  return !!s.turn && agreementClause(sentence) !== null && !answerCandidateIn(s);
}

/** Code's facts per step for the math-truth review (version 3), with any word a story's person shares with the name hidden. */
function stepStatesOf(pkg: OperationPackage, hide: (text: string) => string): MathReviewInput["stepStates"] {
  const text = (v: number | string) => (typeof v === "string" ? hide(v) : v);
  return reviewSteps(pkg).map((st) => ({ step: st.step, ...(st.place ? { place: hide(st.place) } : {}), operation: hide(st.operation), operands: st.operands.map(text), value: text(st.value), after: hide(st.after) }));
}

/** Code's facts of the question's easier example for the math-truth review (version 2), or null. */
function easierFacts(pkg: OperationPackage, hide: (text: string) => string): MathReviewInput["easierExample"] {
  const e = pkg.easierExample;
  if (!e || typeof e.text !== "string" || !Array.isArray(e.steps)) return null;
  const value = (e.answer as { value?: unknown }).value;
  const answer = typeof value === "number" ? value : typeof value === "string" ? hide(value) : null;
  try {
    const twin = { ...pkg, text: e.text, operation: e.operation, answer: { ...pkg.answer, value: e.answer }, steps: e.steps } as OperationPackage;
    return { question: hide(e.text), steps: stepFacts(twin).map((st) => ({ work: hide(st.work), result: typeof st.result === "string" ? hide(st.result) : st.result })), stepStates: stepStatesOf(twin, hide), answer };
  } catch {
    // Final check 5 (2026-11-15): no tutor kind fits the easier example (the multiply kind refuses 0 x 1). Its computed
    // facts still go to the review: its text, its answer and each computed step as code stores it.
    return { question: hide(e.text), steps: e.steps.map((st) => ({ work: hide(computedStep(st)), result: stepResult(st) ?? "" })), answer };
  }
}

/** A computed step as plain text for the review: its kind and its stored values, never the model's or the child's words. */
function computedStep(st: OperationPackage["steps"][number]): string {
  const { id: _id, kind, ...rest } = st as { id?: unknown; kind: string } & Record<string, unknown>;
  void _id;
  return `${kind}: ${JSON.stringify(rest)}`;
}

/** A computed step's result when it stores one as a number or a word. */
function stepResult(st: OperationPackage["steps"][number]): number | string | null {
  const r = st as unknown as Record<string, unknown>;
  for (const key of ["value", "result", "product", "total", "write", "worth"]) {
    const v = r[key];
    if (typeof v === "number" || typeof v === "string") return v;
    if (typeof v === "object" && v !== null && (typeof (v as { value?: unknown }).value === "number" || typeof (v as { value?: unknown }).value === "string")) return (v as { value: number | string }).value;
  }
  return null;
}

/**
 * The last 2 turns the math-truth review reads (version 2): the child's turn Maya answers now and Maya's message before
 * it, as code holds them, the child's name hidden as {name}.
 */
function lastTwoTurns(s: Session, hide: (text: string) => string): MathReviewInput["lastTurns"] {
  const c = s.turns.findLastIndex((t) => t.speaker === "child");
  const child = c >= 0 ? s.turns[c].text : s.turn?.text ?? null;
  const maya = s.turns.slice(0, c >= 0 ? c : s.turns.length).findLast((t) => t.speaker === "maya")?.text ?? null;
  return { maya: maya === null ? null : hide(maya), child: child === null ? null : hide(child) };
}
