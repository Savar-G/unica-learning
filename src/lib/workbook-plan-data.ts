import type { Grade } from "./assessment";
import type { ChildStandard } from "./child-profile";
import type { QuestionRef } from "./question-package";
import type { CurriculumKey, CurriculumLevel, Delivery, Range } from "./workbook-curriculum";
import type { InstructionsTrace } from "./workbook-instructions";
import type { ItemPlan } from "./workbook-item-data";
import type { Omission, PlannedSlot } from "./workbook-page-content";
import type { WorkbookProgressDecision } from "./workbook-progress";
import type { BookSignals } from "./workbook-signals";
import type { WorkbookWhy } from "./workbook-why";

/** Shared ten-day schedule (#479). Apply the range inside each skill's curriculum bound.
 * Fixed benchmarks, measures and fractions keep their values; support and complexity still change.
 * The time limit is a planning estimate, not a measured child completion time.
 */
export interface DayDifficulty {
  numberRange: { min: number; max: number };
  rangeFraction: number;
  helpLevel: "pictures" | "new-ideas-only" | "none";
  difficulty: 1 | 2 | 3;
  storyShare: number;
  maxMinutes: number;
}

/**
 * The page types of a workbook day (DESIGN.md section 7), a closed list for the generator and the templates. The
 * renderer's fixed test template (#309) has "cover" and "practice": "practice" is this "practice"; the cover, the How +
 * Plan page and the back cover are not day pages. U1 to U3 pages are "parent-led", whatever they hold.
 */
export const PAGE_TYPES = [
  "parent-led", "warm-up", "remember-these", "new-idea", "practice", "practice-2", "word-problems", "math-in-the-world",
  "unit-b", "remember-these-mixed-set", "friday-5", "challenge", "show-what-you-know", "level-test",
] as const;

export type PageType = (typeof PAGE_TYPES)[number];

/** The parts of a day (CONTEXT.md section 5): the blocks a page holds. */
export const PART_KINDS = [
  "warm-up", "in-your-head", "fix-it", "remember-these", "try-first", "new-idea", "spot-the-error", "practice",
  "solve-it-two-ways", "word-problems", "picture-stories", "math-in-the-world", "mixed-set", "friday-5", "challenge",
  "show-what-you-know", "level-test", "mini-test", "unit-check", "already-know-it",
] as const;

export type PartKind = (typeof PART_KINDS)[number];

/** One step of a skill: its page budget. */
export interface PlanStep {
  pages: number;
  /** #489: the step has a sum two methods can work (Solve it two ways); absent: unknown, kept. */
  sums?: boolean;
}

/** One skill of a level. */
export interface PlanSkill {
  /** The BC skill map's id. */
  id: string;
  delivery: Delivery;
  /** Its page budget. */
  pages: number;
  /** Its drafted steps (Grade 3 today); none: DEFAULT_STEPS, its pages split evenly. */
  steps: readonly PlanStep[];
}

/** One unit (a BC standard) of a level, its skills in teaching order. */
export interface PlanUnit {
  code: string;
  skills: readonly PlanSkill[];
}

/** A level as the plan reads it: planLevel builds it from the workbook curriculum (G0). */
export interface PlanLevel {
  /** 1 to 30 (U1 to U30). */
  number: number;
  /** The level's workbook budget. */
  workbooks: number;
  pagesPerDay: Range;
  dailyMinutes: Range;
  lead: CurriculumLevel["lead"];
  /** The share of pages held for review, Fix it, warm-up, Friday 5 and tests, 0 to 1. */
  reviewShare: number;
  /** Its units in dependency order. */
  units: readonly PlanUnit[];
  /** The fluency (warm-up) skills of the daily warm-up: the level's, or the nearest earlier level's. */
  fluency: readonly string[];
  /** Each curriculum skill's level number (#489): review takes only skills of this level or an earlier one. */
  skillLevels?: Readonly<Record<string, number>>;
  /** Earlier curriculum steps with code templates, by skill. Personal reviews need this evidence. */
  codeReviewSteps?: Readonly<Record<string, readonly number[]>>;
}

/** Unit A, the level's main unit of the workbook, or unit B, the one beside it. */
export interface PlacementTrace {
  /** I1: the admin's start level. */
  rule: "P0" | "P1" | "P2" | "P3" | "P4" | "P5" | "P9" | "I1";
  reason: string;
  level: string;
  home: string;
  support: string | null;
  rules: string[];
}

export type Track = "A" | "B";

/** A step: unit, skill and step number (from 1). */
export interface StepRef {
  unit: string;
  skill: string;
  step: number;
}

/** A passed step to bring back: the interval it is on (0 to 3: 2 days, 1 week, 3 weeks, 2 months), when it is due. */
export interface SpacedReview {
  skill: string;
  step: number;
  interval: number;
  /** The practice day it is due, counted from this workbook's Day 1 (1); 1 or less is due on Day 1. */
  due: number;
}

/** A miss of the previous workbook still wrong after any fix in the app, up to the day-7 snapshot. */
export interface UnresolvedMiss {
  skill: string;
  /** The question it was: never asked again. */
  question: QuestionRef;
  /** The learning event it was recorded in. */
  event: string;
  result: "wrong" | "blank" | "right_with_help";
  /** The cause id of the wrong answer ("O3"), if known. */
  mistake: string | null;
  /** The worked step id where the child got stuck, if known. */
  stuckStep: string | null;
}

/** One skill in a Fix it box: a new question on it, with fresh numbers. */
export interface FixItem {
  skill: string;
  standard: string;
  mistakes: string[];
  stuckSteps: string[];
  /** The questions and events of the misses: never asked again. */
  avoid: { questions: QuestionRef[]; events: string[] };
  /** The missed spaced reviews of the skill (step and interval). */
  reviews: { step: number; interval: number }[];
}

export interface PlannedPart {
  /** The whole block is optional. It keeps its full item count (D-233, Q6). */
  extra?: boolean;
  /** C3: G1 selects the hardest allowed templates, without adding an untaught step. */
  templateDifficulty?: "hard";
  /** Preferred secure standards, limited to the part's allowed steps. */
  preferStandards?: string[];
  /** P6: reserve this many items per standard, before the general review items. */
  weakChecks?: { unit: string; skills: string[]; items: number }[];
  kind: PartKind;
  /** The unit track it teaches, or null for review, warm-up, tests and mixed work. */
  unit: Track | null;
  /** The step it teaches, for a unit part; null otherwise. */
  step: StepRef | null;
  /** The skill map's ids its items are on. */
  skills: string[];
  /** How many items (at most). */
  items: number;
  /** False on the Friday 5, the mini-test and the level test. */
  hints: boolean;
  /** A worked example (New idea) or an item (Solve it two ways) done two ways. */
  methods?: ["Method 1", "Method 2"];
  /** Faded practice: a full example to watch, then half-finished ones to finish, then the rest alone. */
  faded?: { watch: number; finish: number };
  /** Remember these?: the spaced reviews placed here, 2 items each, before the rest of its skills. */
  reviews?: { skill: string; step: number; interval: number }[];
  /** A placement check (CONTEXT 2): the unit it checks, and for Already know it? its page (1 or 2). */
  check?: { unit: string; page?: 1 | 2 };
  /** The level test: its units, context questions and sittings. */
  test?: { units: string[]; contextQuestions: number; sittings: 1 | 2 };
  fixIt?: FixItem[];
  /**
   * The steps a review, check or test part draws its items from (#489): each a skill and its step, the steps already done
   * before this day (this book's earlier days, passed steps, earlier levels). A null step is the skill's last step (a
   * skill of an earlier level, all of it done). Absent on a part on the plan's own step and on plans before #489.
   * An empty personal review may use today's teaching steps; personal.reviewFallbacks records that exception.
   */
  reviewSteps?: { skill: string; step: number | null }[];
}

export interface PlannedPage {
  /** The weak unit whose first taught day replaces a stories page with practice. */
  weakPractice?: string;
  extraPractice?: boolean;
  extraGap?: number;
  fillingComplete?: boolean;
  /** Filling stopped at the day's time limit (the page's maximum). */
  timeLimited?: boolean;
  /** Filling found no further question the book's rules allow (the page's maximum, as at the time limit). */
  atMaximum?: boolean;
  /** The widest extra gap that kept the page inside its area. */
  gapCap?: number;
  /** How often the page took a question again below its planned count, after a drop (8 at most). */
  refills?: number;
  /** The worked example's panel had no room for its Watch out line beside its method (U4's large type). */
  noWatchOut?: boolean;
  /** A practice page whose floor does not fit beside its full example panel prints a one-line reminder instead (U4 to U9). */
  compactPanel?: boolean;
  /** Approved pipeline capacity. The writer and layout consume this same budget. */
  capacity?: PlannedSlot[];
  capacityChecked?: boolean;
  /** Planned questions the measured page had no room for, before writing: reported, never silent (#489). */
  capacityOmissions?: Omission[];
  itemContracts?: Record<string, ItemPlan | null>;
  /** The attempt each worked-example panel's task was measured with (#746), so the written page prints the example the capacity pass measured. */
  panelAttempts?: Record<string, number>;
  existingSlots?: string[];
  /** The page of the day, from 1. */
  number: number;
  type: PageType;
  /** The track of its teaching parts; null for a page with none. */
  unit: Track | null;
  /** Icon instructions (U1 to U6; read aloud by the parent in U1 to U3) or written ones. */
  instructions: "icons" | "text";
  parts: PlannedPart[];
}

/** A teaching day, a Remember these? day after a pause, or a test workbook's level test, light and mixed days. */
export type DayKind = "teach" | "remember" | "test" | "light" | "mixed";

export interface PlannedDay {
  /** C3 schedule for G1. Number ranges still need each curriculum skill's bound. */
  difficulty?: DayDifficulty;
  shortStories?: boolean;
  /** Pre-generation estimate. L1 must check it again against the generated questions. */
  time?: { estimated: number; required: number; target: number };
  /** 1 to 10. */
  day: number;
  week: 1 | 2;
  kind: DayKind;
  pages: PlannedPage[];
}

export interface RequiredTimeShortfall {
  day: number;
  target: number;
  required: number;
  shortfall: number;
}

export interface ReviewFallback {
  day: number;
  page: number;
  part: PartKind;
  source: "today" | "below-start" | "no-review";
  steps: { skill: string; step: number }[];
  reason: "no eligible review steps";
}

/** Explicit preview-only policy. This does not authorize generation or select a new representation. */
export interface ProgressPlanInput {
  version: 1;
  priorPassedSteps: number;
  decision: Pick<WorkbookProgressDecision, "version" | "snapshotId" | "cutoff" | "curriculum" | "selection" | "target"
    | "status" | "action" | "reason" | "passed" | "representation" | "parentFollowUp" | "focusedPractice" | "repeatIncrement">;
}

export interface WorkbookPlan {
  /** The admin's book instructions the plan was made with, and what each did; absent without instructions. */
  instructions?: InstructionsTrace;
  /** Present only when the caller explicitly supplies a versioned progress decision. Intent, not rendered behavior. */
  progress?: ProgressPlanInput & { checkWork: boolean; teachingDays: number[] };
  /** Multi-skill preview decisions, including whether each target fits this plan. */
  previewDecisions?: (ProgressPlanInput & { teachingDays: number[] })[];
  personal?: BookSignals & {
    start?: PlacementTrace;
    why?: WorkbookWhy;
    /** Whole Extra blocks were exhausted. Keep the book and report the remaining required minutes to the admin. */
    timeShortfalls?: RequiredTimeShortfall[];
    notReviewed?: { unit: string; skills: string[]; reason: "not reviewed: taught in a later book" | "not reviewed: secure on the assessment; no review scheduled in this book" }[];
    reviewFallbacks?: ReviewFallback[];
  };
  level: number;
  lead: PlanLevel["lead"];
  /** Pages a day (D-186) on a teaching day. */
  pagesADay: Range;
  /** The daily time target in minutes: typical, not a limit. */
  timeTarget: Range;
  /** The level's test workbook (4.9). */
  testWorkbook: boolean;
  /** Unit A (in order, when A moves on), unit B, and the unit in the Review slot after a pass with support. */
  units: { A: string[]; B: string | null; support: string | null };
  /** The new steps, in the order they start. */
  newSteps: (StepRef & { day: number; track: Track })[];
  /** The level's review share, and the plan's. */
  reviewShare: { target: number; planned: number };
  /** Skills to fix that had no room in this workbook's boxes. */
  fixItLater: string[];
  /** The spaced reviews due after this workbook (or with no room), counted from the next workbook's Day 1. */
  reviewsAfter: SpacedReview[];
  /** Carried reviews left out: a standard above the school grade that is not secure (D-084). */
  reviewsSkipped: SpacedReview[];
  /**
   * The placement checks of the first workbook (CONTEXT 2): a 4-item unit check for each unit with no assessment
   * evidence, and in Kindergarten (U1 to U3) a 2-page Already know it? check for each unit. A unit counts as secure only
   * when its check comes back passed through the next snapshot.
   */
  checks: { unit: string; kind: "unit-check" | "already-know-it"; day: number }[];
  /** Units of `unassessedUnits` that are not in this level: the placement checks cover the starting level only. */
  checksSkipped: string[];
  extraPractice?: PlannedPage[];
  days: PlannedDay[];
}

/** The part of the child's profile (ChildLearnerProfile) the plan reads: each standard's status. */
export type PlanProfile = {
  standards: readonly Pick<ChildStandard, "code" | "status">[];
};

/** The admin's book instructions the planner applies (src/lib/workbook-instructions.ts): BC standard codes. */
export interface PlanInstructions {
  /** Units of this level that go first and take the extra practice page; a clear secure one is taught too. */
  teachMore: readonly string[];
  /** Units of this level that are review only in this book. */
  teachLess: readonly string[];
  /** Topics below this level that get the P6 checks. */
  addReview: readonly string[];
  /** The start level is the admin's: every weak standard below it, clear or early, gets the P6 checks. */
  weakBelowChecks?: boolean;
  /** Teach less units the test found secure, clear or early sign (a first book still teaches an early one, P5a). */
  securePerTest?: readonly string[];
}

export interface PlanInput {
  /**
   * The curriculum this input was planned on (#812): `curriculumVersion(key)` when planNextBookFromSnapshot made it. A
   * run from a saved next-book plan refuses when today's version differs (nextBookRunPlan). The planner does not read it.
   * Absent: not recorded.
   */
  curriculum?: { key: CurriculumKey; version: string };
  /** Admin book instructions. Absent: the plan is unchanged. */
  instructions?: PlanInstructions;
  /** Opt-in pure preview policy. Omit this property for the unchanged production plan. */
  progress?: ProgressPlanInput;
  /** Preview only. Each skill has one decision from the same frozen snapshot. */
  previewDecisions?: readonly ProgressPlanInput[];
  /** Absent, or without assessment evidence: preserve the previous plan byte for byte. */
  personal?: BookSignals;
  profile: PlanProfile;
  /** The child's school grade now. */
  grade: Grade;
  level: PlanLevel;
  /** Steps passed at 90% or more, by skill id (step mastery, 4.5); a skill not listed has none. */
  passed: Readonly<Record<string, number>>;
  /** The child's workbook number (from 1), and how many workbooks of this level came before this one. */
  workbook: { number: number; inLevel: number };
  /** The spaced reviews carried from earlier workbooks. */
  reviews: readonly SpacedReview[];
  /** Standards flagged for review by the child's teaching evidence. Placement and mastery are independent of these. */
  teachingReviews?: readonly string[];
  /** Last time's spaced reviews marked below 80%: back in Fix it (4.4). */
  missedReviews: readonly SpacedReview[];
  /** The previous workbook's unresolved misses, up to its day-7 snapshot. */
  misses: readonly UnresolvedMiss[];
  /** Whole weeks the family paused before this workbook. */
  pausedWeeks: number;
  /** The unit the last level test passed with support (4.9), or null. */
  support: string | null;
  /** The units (BC standard codes) the assessment had no questions for: checked in the first workbook (CONTEXT 2). */
  unassessedUnits: readonly string[];
  /**
   * How the book moves through the level (#489). "steps", the default: one progression through the level's skills and
   * their steps in skeleton order, the next step at the start of each teaching day, no second unit. "units": the
   * schedule before #489 (unit A and unit B at about 2:1, a step starting when its pages are spent, at most 8).
   */
  progression?: "steps" | "units";
}

export type PlanResult = { ok: true; plan: WorkbookPlan } | { ok: false; reason: string };
