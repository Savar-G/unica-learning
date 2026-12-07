// Team-only speed and tab-away flags of an attempt (UNI-316). They are stored beside the result for the team; they
// never change the placement result and never go into any parent, child or visitor response.
import { TOO_FAST_MS, type AttemptV2AnswerRow, type AttemptV2Flags } from "./types";

export function computeAttemptV2Flags(answers: readonly AttemptV2AnswerRow[]): AttemptV2Flags {
  const tooFast = answers.filter((a) => a.timeMs < TOO_FAST_MS);
  const away = answers.filter((a) => a.awayCount > 0 || a.awayMs > 0);
  return {
    answerCount: answers.length,
    totalTimeMs: answers.reduce((sum, a) => sum + a.timeMs, 0),
    tooFastCount: tooFast.length,
    tooFastRightCount: tooFast.filter((a) => a.right).length,
    tooFastShare: answers.length === 0 ? 0 : tooFast.length / answers.length,
    tooFastQuestionIds: tooFast.map((a) => a.questionId),
    totalAwayCount: answers.reduce((sum, a) => sum + a.awayCount, 0),
    totalAwayMs: answers.reduce((sum, a) => sum + a.awayMs, 0),
    awayQuestionIds: away.map((a) => a.questionId),
  };
}
