// Assessment v2 placement engine (UNI-305). Import it only through `@/lib/assessment-v2`.
export { answer, next, result, start } from "./engine";
export { levelAnswerCounts, type LevelAnswerCount } from "./record";
export { DEFAULT_PLACEMENT_RULES, validateRules } from "./rules";
export {
  DEFAULT_FACTS_RULES, FACT_OPERATIONS, MAX_FACT_ANSWERS, drawFacts, endFacts, factAnswers, factOperations, factsClock, factsResult, factsResultOf, factsResultView, factsRulesProblem,
  factsView, parseFactResponse, parseFactsSession, publicFactsResult, replayFactsSession, scoreFacts, startFacts, submitFact, validateFactsRules,
} from "./facts";
export type * from "./facts";
export { LINE_CROSSINGS } from "./types";
export type * from "./types";
