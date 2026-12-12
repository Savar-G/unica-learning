// Rebuilds an attempt's engine state from its pinned ladder, its pinned rules and its stored answers, in order.
import { answer, next, start, type PlacementState, type ServedQuestion } from "@/lib/assessment-v2";
import type { LadderInput } from "@/lib/workbook-v2-bank/ladder-reader";
import { isQuotientOnlyDivision, isTwoBox } from "./test-screen";
import { InvalidAttemptData } from "./stored-placement";
import { isV2Grade, type AttemptV2AnswerRow, type AttemptV2Row, type PublicQuestionV2 } from "./types";

export interface Replayed { state: PlacementState; step: ServedQuestion | "finished" }

/** The state after every stored answer. Throws when a stored answer is not the question the engine serves there. */
export function replayAttempt(read: LadderInput, attempt: AttemptV2Row, answers: readonly AttemptV2AnswerRow[]): Replayed {
  if (!isV2Grade(attempt.grade)) throw new InvalidAttemptData("grade");
  let state = start({ grade: attempt.grade, ladder: read.ladder, rules: attempt.rules, seed: attempt.seed });
  for (const [position, stored] of answers.entries()) {
    const step = next(state);
    if (step === "finished" || position !== stored.position || step.question.id !== stored.questionId
      || step.levelId !== stored.levelId || step.topicId !== stored.topicId) {
      throw new InvalidAttemptData("answer sequence");
    }
    state = answer(state, step, stored.right);
  }
  return { state, step: next(state) };
}

/** A served question as the child sees it: the prompt and the shape of the boxes, never the answer. */
export function publicQuestion(step: ServedQuestion, read: LadderInput): PublicQuestionV2 {
  const key = read.answers[step.question.id];
  if (!key) throw new Error(`Question ${step.question.id} has no answer key on the pinned ladder.`);
  return {
    levelId: step.levelId,
    topicId: step.topicId,
    question: { id: step.question.id, prompt: step.question.prompt },
    form: key.form,
    ...(key.presentation && { presentation: key.presentation }),
    boxesCount: key.boxes.length,
    lowestTerms: key.lowestTerms,
  };
}

type AnswerLocation = Pick<AttemptV2AnswerRow, "levelId" | "topicId" | "questionId">;

export function pinnedQuestion(read: Pick<LadderInput, "ladder">, answer: AnswerLocation) {
  const level = read.ladder.find(({ id }) => id === answer.levelId);
  const topic = level?.groups.flatMap(({ topics }) => topics).find(({ id }) => id === answer.topicId);
  return topic?.questions.find(({ id }) => id === answer.questionId);
}

/**
 * How many of the stored answers were to two-box questions (a fraction, a quotient and remainder), by the forms of the
 * pinned ladder. The child's box hint shows on the first three of a test, so a reload, another device or a read that
 * skips questions keeps the count (UNI-321 D7). Derived, never stored.
 */
export const twoBoxAnsweredOf = (read: Pick<LadderInput, "answers" | "ladder">, answers: readonly AnswerLocation[]): number =>
  answers.filter((row) => {
    const key = read.answers[row.questionId];
    return !!key && (isTwoBox(key.form) || isQuotientOnlyDivision(pinnedQuestion(read, row)?.prompt ?? "", key.form));
  }).length;
