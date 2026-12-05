// The v2 report's wording (UNI-365): the one table of sentences, the typed fill, the topic-name seam and the
// known-mistake notes. See table.ts for the rules.
export { REPORT_STATES, SECTIONS, SECTION_LABELS, STATE_LABELS, WORDING, WORDING_KEYS, type ReportState, type WordingEntry, type WordingKey, type WordingSection } from "./table";
export { SLOT_TYPES, midSentence, type SlotName } from "./slots";
export { fillWording, fixedWording, logReportTextMissing, slotsOfText, type FillOptions, type FixedWordingKey, type SlotsOf, type TextMissingEvent, type TextMissingReason, type TextMissingSink } from "./fill";
export { PLACEHOLDER_PREFIX, factRowName, isProductionRuntime, readTopicNames, topicNames, type FactOperation, type TopicName, type TopicNameOptions, type TopicNames, type TopicTitleReader } from "./topic-names";
export { KNOWN_MISTAKES, knownMistake, type KnownMistake } from "./mistakes";
export { COPY_RULES, copyRuleProblems, type CopyRule } from "./copy-rules";
