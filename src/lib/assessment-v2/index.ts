// Assessment v2 placement engine (UNI-305). Import it only through `@/lib/assessment-v2`.
export { answer, next, result, start } from "./engine";
export { DEFAULT_PLACEMENT_RULES } from "./rules";
export {
  DEFAULT_FACTS_RULES, FACT_OPERATIONS, drawFacts, endFacts, factOperations, factsClock, factsResult, factsView, scoreFacts, startFacts, submitFact,
  validateFactsRules,
} from "./facts";
export type * from "./facts";
export type * from "./types";
