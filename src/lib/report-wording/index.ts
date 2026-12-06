// The v2 report's wording (UNI-365): the one table of sentences, the typed fill, the topic-name seam and the
// known-mistake notes. See table.ts for the rules.
export {
  EMAIL_ORDER, EMAIL_STATES, GRADE_FITS, REPORT_STATES, RUSH_STATES, SECTIONS, SECTION_LABELS, START_STATES, STATE_PART_LABELS, STATUSES, WORDING, WORDING_KEYS,
  emailActions, stateLabel, wordingFor, wordingShows,
  type EmailActions, type EmailFacts, type GradeFit, type ReportState, type ReportStatus, type RushState, type StartState, type StateRule, type WordingEntry, type WordingKey, type WordingSection,
} from "./table";
export { COPY_RULE_EXEMPTIONS, SLOT_TYPES, gradeNumber, midSentence, type SlotName } from "./slots";
export { CHECK_SLOTS, UNKNOWN_KEY, fillWording, fixedWording, logReportTextMissing, slotsOfText, type FillArgs, type FillOptions, type FixedWordingKey, type SlotsOf, type TextMissingEvent, type TextMissingReason, type TextMissingSink } from "./fill";
export { PLACEHOLDER_PREFIX, factRowName, isProductionRuntime, isSeamPlaceholder, readTopicNames, topicNames, type FactOperation, type TopicName, type TopicNameOptions, type TopicNames, type TopicTitleReader } from "./topic-names";
export { KNOWN_MISTAKES, knownMistake, type KnownMistake } from "./mistakes";
export { COPY_RULES, copyRuleProblems, type CopyRule } from "./copy-rules";
