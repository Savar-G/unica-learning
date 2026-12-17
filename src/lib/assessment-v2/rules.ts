import { LINE_CROSSINGS, type PlacementRules } from "./types";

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
} as const satisfies Record<{ [K in keyof PlacementRules]-?: PlacementRules[K] extends number ? K : never }[keyof PlacementRules], number>;

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (v: unknown, min: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min;

/** The rung of the lowest level above the line; 1 without one. The numbered levels are in order with no level missing. */
export const lineRung = ({ lowerLine, liveLevels }: PlacementRules): number =>
  lowerLine ? Math.max(1, lowerLine.level - (liveLevels?.lower ?? 1) + 1) : 1;

/** Each continuation in topicCheck reaches the next step with exactly moreAt correct answers. */
function validateCheck(steps: unknown) {
  if (!Array.isArray(steps) || !steps.length) throw new Error("Rule topicCheck needs at least one step.");
  let asked = 0;
  let correct = 0;
  for (const [i, step] of steps.entries()) {
    if (!record(step) || !whole(step.questions, asked + 1)) throw new Error("Rule topicCheck questions must increase.");
    const width = step.questions - asked;
    const best = correct + width;
    if (!whole(step.masteredAt, correct + 1) || step.masteredAt > best) throw new Error("Rule topicCheck mastery is unreachable.");
    const more = step.moreAt;
    if (i === steps.length - 1 ? more !== undefined : !whole(more, correct) || more >= step.masteredAt) {
      throw new Error("Rule topicCheck needs a reachable continuation exactly between steps.");
    }
    const target = typeof more === "number" ? more : step.masteredAt;
    if (step.stopAtWrong !== undefined && (!whole(step.stopAtWrong, 1) || step.stopAtWrong > width || best - step.stopAtWrong >= target)) {
      throw new Error("Rule topicCheck has an inconsistent early stop.");
    }
    asked = step.questions;
    correct = target;
  }
}

/** Also used to decode the pinned rules of older attempts, independently of today's defaults. */
export function validateRules(rules: unknown): asserts rules is PlacementRules {
  if (!record(rules) || typeof rules.version !== "string" || !rules.version.trim()) throw new Error("Rules need a version.");
  for (const [field, least] of Object.entries(RULE_MINIMUMS)) {
    if (!whole(rules[field], least)) throw new Error(`Rule ${field} must be a whole number of at least ${least}.`);
  }
  if (Number(rules.probeFailWrong) > Number(rules.probeKeyTopics)) throw new Error("Rule probeFailWrong exceeds the number of key topics.");
  if (rules.runRootCause !== undefined && typeof rules.runRootCause !== "boolean") throw new Error("Rule runRootCause must be boolean.");
  const range = rules.liveLevels;
  if (range !== undefined && (!record(range) || !whole(range.lower, 1) || !whole(range.upper, range.lower) || range.upper > 99)) {
    throw new Error("Rule liveLevels must be a numbered level range.");
  }
  const line = rules.lowerLine;
  if (line !== undefined && (!record(line) || !whole(line.level, 1) || !LINE_CROSSINGS.some((one) => one === line.crossing))) {
    throw new Error("Rule lowerLine needs a level and a known crossing.");
  }
  validateCheck(rules.topicCheck);
}
