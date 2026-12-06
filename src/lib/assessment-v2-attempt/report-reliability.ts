import type { StoredAttemptV2 } from "./types";

export const REPORT_RUSH_RULE = { minimumAnswers: 15, fastMs: 4000, minimumWrongFastShare: 0.5 };

/** Speed only changes the report's treatment of the result. Facts are stored separately. */
export function isClearlyRushed({ attempt, answers }: StoredAttemptV2): boolean {
  return attempt.result !== null && attempt.result.status !== "clear"
    && answers.length >= REPORT_RUSH_RULE.minimumAnswers
    && answers.filter(({ right, timeMs }) => !right && timeMs < REPORT_RUSH_RULE.fastMs).length
      >= answers.length * REPORT_RUSH_RULE.minimumWrongFastShare;
}
