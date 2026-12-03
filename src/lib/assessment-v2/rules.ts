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
