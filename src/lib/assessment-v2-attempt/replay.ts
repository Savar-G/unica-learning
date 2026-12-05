// Rebuilds an attempt's engine state from its pinned ladder, its pinned rules and its stored answers, in order.
import { answer, next, start, type PlacementRules, type PlacementState, type ServedQuestion } from "@/lib/assessment-v2";
import type { LadderInput } from "@/lib/workbook-v2-bank/ladder-reader";
import type { AttemptV2AnswerRow, AttemptV2Row, PublicQuestionV2 } from "./types";

export interface Replayed { state: PlacementState; step: ServedQuestion | "finished" }

/** The state after every stored answer. Throws when a stored answer is not the question the engine serves there. */
export function replayAttempt(read: LadderInput, attempt: AttemptV2Row, answers: readonly AttemptV2AnswerRow[]): Replayed {
  let state = start({ grade: attempt.grade, ladder: read.ladder, rules: attempt.rules, seed: attempt.seed });
  for (const stored of answers) {
    const step = next(state);
    if (step === "finished" || step.question.id !== stored.questionId) {
      throw new Error(`Attempt ${attempt.id}: stored answer ${stored.position} (${stored.questionId}) is not the question the pinned ladder serves.`);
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
    boxesCount: key.boxes.length,
    lowestTerms: key.lowestTerms,
  };
}

/**
 * About how many questions are left, for the child's progress bar: the questions before the safety net of the pinned
 * rules, and at least 1 while the test is open. The engine can stop sooner (most tests do), never much later.
 */
export const questionsLeftOf = (rules: PlacementRules, answeredCount: number): number => Math.max(1, rules.safetyNetQuestions - answeredCount);
