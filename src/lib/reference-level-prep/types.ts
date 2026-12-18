import type { GapHint, StepFeatures } from "@/lib/reference-method/types";

export const TOPICS_PER_LEVEL = 20;
export const SHEETS_PER_TOPIC = 10;
export const SIDES = ["a", "b"] as const;
export type Side = (typeof SIDES)[number];
export const PAGES_PER_TOPIC = SHEETS_PER_TOPIC * SIDES.length;
export const LINES_PER_LEVEL = TOPICS_PER_LEVEL * PAGES_PER_TOPIC;

export interface LevelKey {
  source: string;
  level: string;
  unicaLevel: string;
}

export interface TopicMapEntry {
  topic: number;
  code: string;
  title: string;
  stdTimeMin: [number, number] | "not_stated";
  unicaPages: [number, number];
  sheets: number;
  referenceSheets: [number, number];
  referenceSheetsFrom: "contents" | "ten_in_order";
  photographed: string[];
  notVerified: string[];
  unphotographedA: number;
  unphotographedB: number;
  gaps: { noMethod: number; stepNotKnown: number };
  method: { ref: string; status: string; digest: string };
}

export interface TopicMap extends LevelKey {
  kind: "level_topic_map";
  topics: TopicMapEntry[];
}

export const LINE_ROLES = ["example", "practice", "word"] as const;
export type LineRole = (typeof LINE_ROLES)[number];
export const LINE_KINDS = ["observed", "interpolated", "own"] as const;
export type LineKind = (typeof LINE_KINDS)[number];

export interface LadderLine {
  topic: number;
  code: string;
  sheet: number;
  side: Side;
  unicaPage: number;
  role: LineRole;
  step: string;
  kind: LineKind;
  cites: string[];
  sameTopicOnly: boolean;
  reason: string;
  hasExample?: false;
  dropsScaffold?: true;
  reviewPosition?: "top_of_page";
}

export interface Ladder extends LevelKey {
  kind: "level_ladder";
  lines: LadderLine[];
}

export const PAGE_STATES = ["no_photo", "not_verified"] as const;
export type PageState = (typeof PAGE_STATES)[number];

export interface MissingStep {
  topic: number;
  code: string;
  step: string;
  kind: "no_method" | "step_not_known";
  words: string;
  pages: string[];
  hints: GapHint[];
  highlights: string[];
  priorLevelReview: boolean;
  neededToFill: string;
}

export interface MissingPage {
  topic: number;
  code: string;
  ref: string;
  state: PageState;
  neededToFill: string;
}

export interface WorkedExampleApproval {
  id: string;
  topic: number;
  step: string;
  approvedOn: string;
}

export interface PriorReviewSkip {
  confirmedOn: string;
  steps: Pick<MissingStep, "topic" | "step">[];
}

export interface WorkedExampleDecisions {
  examples: WorkedExampleApproval[];
  priorReviewSkip?: PriorReviewSkip;
}

export interface FilledStep {
  topic: number;
  code: string;
  step: string;
  words: string;
  pages: string[];
  example: string;
  approvedOn: string;
}

export interface MissingReport extends LevelKey {
  kind: "level_missing_report";
  reviewTopics: number[];
  steps: MissingStep[];
  filled?: FilledStep[];
  skipped?: (MissingStep & { confirmedOn: string })[];
  openers: MissingPage[];
  aSides: MissingPage[];
  bSides: MissingPage[];
  counts: { noMethod: number; stepNotKnown: number; filled?: number; skipped?: number; openers: number; aSides: number; bSides: number };
}

export const FORM_STATUSES = ["mapped", "missing_shape", "capability_gap"] as const;
export type FormStatus = (typeof FORM_STATUSES)[number];

export interface ShapeTry {
  shape: string;
  result: "prints" | "refuses" | "wrong_answer";
}

export interface QuestionForm {
  form: string;
  features: StepFeatures | "not_stated";
  status: FormStatus;
  shape: string | null;
  reason: string;
  items: number;
  pages: string[];
  examples: string[];
  tried: ShapeTry[];
}

export interface PageFeatureGap {
  kind: string;
  what: "scaffold" | "worked_example";
  pages: string[];
  reason: string;
}

export interface ShapeMap extends LevelKey {
  kind: "level_shape_map";
  shapes: string[];
  totalItems: number;
  mappedItems: number;
  missingItems: number;
  forms: QuestionForm[];
  pageFeatures: PageFeatureGap[];
}
