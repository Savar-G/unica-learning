import type { PlacementRules } from "./types";

/** The UNI-305 spec defaults. A change to any value is a new version. */
export const DEFAULT_PLACEMENT_RULES: PlacementRules = {
  version: "2026-12-03.1",
  startOffset: 1,
  probeKeyTopics: 3,
  probeFailWrong: 2,
  fastClimbAfterPasses: 2,
  fastClimbStep: 2,
  // 3/3 mastered; 2 wrong among the first 3 stops; 2/3 asks 2 more (4/5 mastered); 3/5 asks 2 more (5/7 mastered).
  topicCheck: [
    { questions: 3, masteredAt: 3, moreAt: 2, stopAtWrong: 2 },
    { questions: 5, masteredAt: 4, moreAt: 3 },
    { questions: 7, masteredAt: 5 },
  ],
  holeMaxSize: 2,
  maxGapSlots: 2,
  confirmStreak: 5,
  maxConfirmSteps: 2,
  safetyNetQuestions: 40,
};

/** The whole-number rule fields and the least value each may take. */
const RULE_MINIMUMS = {
  startOffset: 0,
  probeKeyTopics: 1,
  probeFailWrong: 1,
  fastClimbAfterPasses: 0,
  fastClimbStep: 1,
  holeMaxSize: 0,
  maxGapSlots: 0,
  confirmStreak: 1,
  maxConfirmSteps: 0,
  safetyNetQuestions: 1,
} as const satisfies Partial<Record<keyof PlacementRules, number>>;

/** Throws on a numeric rule that is not a whole number at or above its least value (a step of 0 would never end). */
export function validateRules(rules: PlacementRules): void {
  for (const [field, least] of Object.entries(RULE_MINIMUMS)) {
    const value: unknown = rules[field as keyof typeof RULE_MINIMUMS];
    if (typeof value !== "number" || !Number.isInteger(value) || value < least) {
      throw new Error(`Rule ${field} must be a whole number of at least ${least}; it is ${String(value)}.`);
    }
  }
}
