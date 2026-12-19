export interface TestQuestion {
  id: string;
  prompt: string;
}

export interface LadderTopic {
  id: string;
  key: boolean;
  tested: boolean;
  buildsOn: string[];
  questions: TestQuestion[];
}

export interface LadderGroup {
  id: string;
  topics: LadderTopic[];
}

export interface LadderLevel {
  id: string;
  name: string;
  groups: LadderGroup[];
}

export type Ladder = LadderLevel[];

export interface TopicCheckStep {
  questions: number;
  masteredAt: number;
  moreAt?: number;
  stopAtWrong?: number;
}

export interface PlacementLevelRange {
  lower: number;
  upper: number;
}

export const LINE_CROSSINGS = ["streak", "topic-check", "basics", "topic-check-e2"] as const;
export type LineCrossing = (typeof LINE_CROSSINGS)[number];

export interface LowerLine {
  level: number;
  crossing: LineCrossing;
}

export interface PlacementRules {
  version: string;
  lowerLine?: LowerLine;
  level2AddingGap?: "e2";
  liveLevels?: PlacementLevelRange;
  startOffset: number;
  probeKeyTopics: number;
  probeFailWrong: number;
  fastClimbAfterPasses: number;
  fastClimbStep: number;
  topicCheck: TopicCheckStep[];
  holeMaxSize: number;
  maxGapSlots: number;
  confirmStreak: number;
  maxConfirmSteps: number;
  safetyNetQuestions: number;
  runRootCause?: boolean;
}

export interface PlacementInput {
  grade: number;
  ladder: Ladder;
  rules: PlacementRules;
  seed: number;
}

export interface GivenAnswer {
  topicId: string;
  questionId: string;
  right: boolean;
}

export interface PlacementState extends PlacementInput {
  answers: GivenAnswer[];
}

export interface ServedQuestion {
  levelId: string;
  topicId: string;
  question: TestQuestion;
}

export interface LevelOutcome {
  levelId: string;
  passed: boolean;
  by: "probe" | "jump" | "key-topics";
}

export interface TopicRef {
  levelId: string;
  topicId: string;
}

export type GapTopic = TopicRef & ({ source: "hole" } | { source: "builds-on"; explains: TopicRef });

export type PlacementStatus = "placed" | "early-sign" | "clear";

export type RootCauseStatus = "checked" | "not-checked" | "not-needed" | "skipped";

export type LevelEvidenceState =
  | "not-asked"
  | "not-assessed"
  | "checked"
  | "mastered"
  | "not-passed"
  | "not-finished"
  | "not-reached";

export interface LevelEvidence {
  levelId: string;
  state: LevelEvidenceState;
}

export type TopicEvidenceState = "passed-test-questions" | "not-passed" | "checked-in-probe" | "answered" | "not-finished";

export interface TopicEvidence extends TopicRef {
  state: TopicEvidenceState;
  answers: boolean[];
  verdict: boolean | null;
}

export interface RecordedAnswer extends GivenAnswer {
  levelId: string;
}

export interface PlacementResult {
  rulesVersion: string;
  status: PlacementStatus;
  start: TopicRef | null;
  workingLevel?: string | null;
  cutStep: 2 | 3 | 4 | null;
  rootCauseStatus: RootCauseStatus;
  gapTopics: GapTopic[];
  levelEvidence: LevelEvidence[];
  topicStates: TopicEvidence[];
  levels: LevelOutcome[];
  answers: RecordedAnswer[];
}
