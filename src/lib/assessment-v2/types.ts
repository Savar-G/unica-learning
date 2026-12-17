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

export interface PlacementLevelRange {
  lower: number;
  upper: number;
}

/**
 * How a start may cross down over the line (UNI-383).
 * streak: the confirm rule, five in a row on the topic below, so one slip can cross it.
 * topic-check: only a failed topic check crosses it; a check the safety net stopped does not.
 * basics: as topic-check. Getting three or more of the four adding and subtracting questions right moves the start
 * back above the line.
 */
export const LINE_CROSSINGS = ["streak", "topic-check", "basics"] as const;
export type LineCrossing = (typeof LINE_CROSSINGS)[number];

export interface LowerLine {
  /** No test starts below this numbered level, and a start crosses below it only by `crossing`. */
  level: number;
  crossing: LineCrossing;
}

export interface PlacementRules {
  version: string;
  /** Only on a ladder that reaches below the line. Absent: the test starts and moves down as it always has. */
  lowerLine?: LowerLine;
  /** The numbered levels on this attempt's ladder. Older attempts used ladder positions directly. */
  liveLevels?: PlacementLevelRange;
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

/**
 * A topic below the start that the child may not know, kept for repair. `source` says which rule found it: the hole rule
 * of step 3, or the root-cause check of step 4, whose topic `explains` the start topic it builds on.
 */
export type GapTopic = TopicRef & ({ source: "hole" } | { source: "builds-on"; explains: TopicRef });

/**
 * placed: a start topic. clear: past the top level (no start). early-sign: the safety net stopped step 2 or 3, so the
 * start is the safe one the first stop decided, never a Clear.
 */
export type PlacementStatus = "placed" | "early-sign" | "clear";

/**
 * checked: step 4 ran to the end. not-checked: the safety net stopped it. not-needed: a Clear, two holes with recorded
 * wrong answers already fill the gap list, or the start topic builds on no tested topic. skipped: the rules turn step 4 off.
 */
export type RootCauseStatus = "checked" | "not-checked" | "not-needed" | "skipped";

/**
 * What the test found about one level, lowest first:
 * - not-asked: no answer in the level, below the highest level the test reached (or skipped by a jump)
 * - not-assessed: only root-cause (step 4) questions were asked there
 * - checked: the probe passed (or a jump passed it and later questions there all held)
 * - mastered: every key topic passed a full check
 * - not-passed: a probe or a key-topic check failed, and the level was not mastered after
 * - not-finished: the safety net stopped the level's probe before it had a result
 * - not-reached: above every level the test asked
 */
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

/**
 * passed-test-questions: a full topic check found it mastered (met only through test rows, so never "mastered").
 * not-passed: a full topic check did not. checked-in-probe: only probe answers, no check. answered: answers without a
 * check outside a probe (a root-cause question answered right). not-finished: the safety net stopped its check.
 */
export type TopicEvidenceState = "passed-test-questions" | "not-passed" | "checked-in-probe" | "answered" | "not-finished";

export interface TopicEvidence extends TopicRef {
  state: TopicEvidenceState;
  /** Every answer on the topic, in order. */
  answers: boolean[];
  /** The result of its last full topic check; null when none finished. */
  verdict: boolean | null;
}

export interface RecordedAnswer extends GivenAnswer {
  levelId: string;
}

export interface PlacementResult {
  rulesVersion: string;
  status: PlacementStatus;
  /** The start topic; null for a Clear. */
  start: TopicRef | null;
  /**
   * The level the child works at: the level step 2 settled on, before the boundary and confirm checks moved the start
   * down, capped at the top level (a Clear candidate pulled back keeps the top level). The start topic's level when the
   * safety net stopped step 2. Null for a Clear. Absent on a result stored before the engine recorded it.
   */
  workingLevel?: string | null;
  /** The step the safety net first stopped; null when it never did. */
  cutStep: 2 | 3 | 4 | null;
  rootCauseStatus: RootCauseStatus;
  /**
   * At most `maxGapSlots` gap topics below the start, each with a recorded wrong answer: holes first, then builds-on
   * topics, each lowest first.
   */
  gapTopics: GapTopic[];
  /** One entry per ladder level, lowest first. */
  levelEvidence: LevelEvidence[];
  /** Every topic asked, in ladder order. */
  topicStates: TopicEvidence[];
  /** Every level result, in the order it became known. A working level whose key topics all pass shows twice. */
  levels: LevelOutcome[];
  answers: RecordedAnswer[];
}
