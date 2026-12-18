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

export interface DayDifficulty {
  numberRange: { min: number; max: number };
  rangeFraction: number;
  helpLevel: "pictures" | "new-ideas-only" | "none";
  difficulty: 1 | 2 | 3;
  storyShare: number;
  maxMinutes: number;
}

export const PAGE_TYPES = [
  "parent-led", "warm-up", "remember-these", "new-idea", "practice", "practice-2", "word-problems", "math-in-the-world",
  "unit-b", "remember-these-mixed-set", "friday-5", "challenge", "show-what-you-know", "level-test",
] as const;

export type PageType = (typeof PAGE_TYPES)[number];

export const PART_KINDS = [
  "warm-up", "in-your-head", "fix-it", "remember-these", "try-first", "new-idea", "spot-the-error", "practice",
  "solve-it-two-ways", "word-problems", "picture-stories", "math-in-the-world", "mixed-set", "friday-5", "challenge",
  "show-what-you-know", "level-test", "mini-test", "unit-check", "already-know-it",
] as const;

export type PartKind = (typeof PART_KINDS)[number];

export interface PlanStep {
  pages: number;
  sums?: boolean;
}

export interface PlanSkill {
  id: string;
  delivery: Delivery;
  pages: number;
  steps: readonly PlanStep[];
}

export interface PlanUnit {
  code: string;
  skills: readonly PlanSkill[];
}

export interface PlanLevel {
  number: number;
  workbooks: number;
  pagesPerDay: Range;
  dailyMinutes: Range;
  lead: CurriculumLevel["lead"];
  reviewShare: number;
  units: readonly PlanUnit[];
  fluency: readonly string[];
  skillLevels?: Readonly<Record<string, number>>;
  codeReviewSteps?: Readonly<Record<string, readonly number[]>>;
}

export interface PlacementTrace {
  rule: "P0" | "P1" | "P2" | "P3" | "P4" | "P5" | "P9" | "I1";
  reason: string;
  level: string;
  home: string;
  support: string | null;
  rules: string[];
}

export type Track = "A" | "B";

export interface StepRef {
  unit: string;
  skill: string;
  step: number;
}

export interface SpacedReview {
  skill: string;
  step: number;
  interval: number;
  due: number;
}

export interface UnresolvedMiss {
  skill: string;
  question: QuestionRef;
  event: string;
  result: "wrong" | "blank" | "right_with_help";
  mistake: string | null;
  stuckStep: string | null;
}

export interface FixItem {
  skill: string;
  standard: string;
  mistakes: string[];
  stuckSteps: string[];
  avoid: { questions: QuestionRef[]; events: string[] };
  reviews: { step: number; interval: number }[];
}

export interface PlannedPart {
  extra?: boolean;
  templateDifficulty?: "hard";
  preferStandards?: string[];
  weakChecks?: { unit: string; skills: string[]; items: number }[];
  kind: PartKind;
  unit: Track | null;
  step: StepRef | null;
  skills: string[];
  items: number;
  hints: boolean;
  methods?: ["Method 1", "Method 2"];
  faded?: { watch: number; finish: number };
  reviews?: { skill: string; step: number; interval: number }[];
  check?: { unit: string; page?: 1 | 2 };
  test?: { units: string[]; contextQuestions: number; sittings: 1 | 2 };
  fixIt?: FixItem[];
  reviewSteps?: { skill: string; step: number | null }[];
}

export interface PlannedPage {
  weakPractice?: string;
  extraPractice?: boolean;
  extraGap?: number;
  fillingComplete?: boolean;
  timeLimited?: boolean;
  atMaximum?: boolean;
  gapCap?: number;
  refills?: number;
  noWatchOut?: boolean;
  compactPanel?: boolean;
  capacity?: PlannedSlot[];
  capacityChecked?: boolean;
  capacityOmissions?: Omission[];
  itemContracts?: Record<string, ItemPlan | null>;
  panelAttempts?: Record<string, number>;
  existingSlots?: string[];
  number: number;
  type: PageType;
  unit: Track | null;
  instructions: "icons" | "text";
  parts: PlannedPart[];
}

export type DayKind = "teach" | "remember" | "test" | "light" | "mixed";

export interface PlannedDay {
  difficulty?: DayDifficulty;
  shortStories?: boolean;
  time?: { estimated: number; required: number; target: number };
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

export interface ProgressPlanInput {
  version: 1;
  priorPassedSteps: number;
  decision: Pick<WorkbookProgressDecision, "version" | "snapshotId" | "cutoff" | "curriculum" | "selection" | "target"
    | "status" | "action" | "reason" | "passed" | "representation" | "parentFollowUp" | "focusedPractice" | "repeatIncrement">;
}

export interface WorkbookPlan {
  instructions?: InstructionsTrace;
  progress?: ProgressPlanInput & { checkWork: boolean; teachingDays: number[] };
  previewDecisions?: (ProgressPlanInput & { teachingDays: number[] })[];
  personal?: BookSignals & {
    start?: PlacementTrace;
    why?: WorkbookWhy;
    timeShortfalls?: RequiredTimeShortfall[];
    notReviewed?: { unit: string; skills: string[]; reason: "not reviewed: taught in a later book" | "not reviewed: secure on the assessment; no review scheduled in this book" }[];
    reviewFallbacks?: ReviewFallback[];
  };
  level: number;
  lead: PlanLevel["lead"];
  pagesADay: Range;
  timeTarget: Range;
  testWorkbook: boolean;
  units: { A: string[]; B: string | null; support: string | null };
  newSteps: (StepRef & { day: number; track: Track })[];
  reviewShare: { target: number; planned: number };
  fixItLater: string[];
  reviewsAfter: SpacedReview[];
  reviewsSkipped: SpacedReview[];
  checks: { unit: string; kind: "unit-check" | "already-know-it"; day: number }[];
  checksSkipped: string[];
  extraPractice?: PlannedPage[];
  days: PlannedDay[];
}

export type PlanProfile = {
  standards: readonly Pick<ChildStandard, "code" | "status">[];
};

export interface PlanInstructions {
  teachMore: readonly string[];
  teachLess: readonly string[];
  addReview: readonly string[];
  weakBelowChecks?: boolean;
  securePerTest?: readonly string[];
}

export interface PlanInput {
  curriculum?: { key: CurriculumKey; version: string };
  instructions?: PlanInstructions;
  progress?: ProgressPlanInput;
  previewDecisions?: readonly ProgressPlanInput[];
  personal?: BookSignals;
  profile: PlanProfile;
  grade: Grade;
  level: PlanLevel;
  passed: Readonly<Record<string, number>>;
  workbook: { number: number; inLevel: number };
  reviews: readonly SpacedReview[];
  missedReviews: readonly SpacedReview[];
  misses: readonly UnresolvedMiss[];
  pausedWeeks: number;
  support: string | null;
  unassessedUnits: readonly string[];
  progression?: "steps" | "units";
}

export type PlanResult = { ok: true; plan: WorkbookPlan } | { ok: false; reason: string };
