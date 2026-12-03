// Public types of the placement engine (Assessment v2, UNI-305). Everything here is plain JSON data.

/** One test question as the frozen bank gives it. The engine reads only the id and the prompt; it never marks. */
export interface TestQuestion {
  id: string;
  prompt: string;
}

export interface LadderTopic {
  id: string;
  /** A key topic is one the quick probe asks about. */
  key: boolean;
  tested: boolean;
  /** Ids of up to two earlier topics this one builds on. The root-cause check asks about them below a start here. */
  buildsOn: string[];
  questions: TestQuestion[];
}

export interface LadderGroup {
  id: string;
  topics: LadderTopic[];
}

/** One frozen level. Its topics run in teaching order, group by group. */
export interface LadderLevel {
  id: string;
  name: string;
  groups: LadderGroup[];
}

/** The frozen levels, lowest first. */
export type Ladder = LadderLevel[];

/** One step of the topic check. `questions` counts every question of the check so far. */
export interface TopicCheckStep {
  questions: number;
  /** Mastered when this many are right after `questions`. */
  masteredAt: number;
  /** With exactly this many right, the check goes on to the next step. */
  moreAt?: number;
  /** Not mastered as soon as this many are wrong in this step. */
  stopAtWrong?: number;
}

export interface PlacementRules {
  version: string;
  /** The first probe is this many levels below the grade. */
  startOffset: number;
  probeKeyTopics: number;
  /** The probe fails at this many wrong answers. */
  probeFailWrong: number;
  fastClimbAfterPasses: number;
  fastClimbStep: number;
  topicCheck: TopicCheckStep[];
  holeMaxSize: number;
  maxGapSlots: number;
  confirmStreak: number;
  maxConfirmSteps: number;
  safetyNetQuestions: number;
  /** Step 4, the root-cause check, runs unless this is false. It never changes the start. */
  runRootCause?: boolean;
}

export interface PlacementInput {
  /** School grade; Kindergarten is 0. */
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

/**
 * How a level's result became known: its own probe, a passed jump over it, or (after a failed probe) topic checks
 * that found every key topic mastered.
 */
export interface LevelOutcome {
  levelId: string;
  passed: boolean;
  by: "probe" | "jump" | "key-topics";
}

export interface TopicRef {
  levelId: string;
  topicId: string;
}

/** Where the child starts: a topic (of the working level or, after the confirm rule, the level below), or past the top. */
export type Placement = ({ kind: "topic" } & TopicRef) | { kind: "clear"; topLevelId: string };

/**
 * A topic below the start that the child may not know, kept for repair. `source` says which rule found it: the hole rule
 * of step 3, or the root-cause check of step 4, whose topic `explains` the start topic it builds on.
 */
export type GapTopic = TopicRef & ({ source: "hole" } | { source: "builds-on"; explains: TopicRef });

export interface PlacementResult {
  rulesVersion: string;
  placement: Placement;
  /** At most `maxGapSlots` gap topics below the start: holes first, then builds-on topics, each lowest first. */
  gapTopics: GapTopic[];
  /** Every level result, in the order it became known. A working level whose key topics all pass shows twice. */
  levels: LevelOutcome[];
  answers: GivenAnswer[];
}
