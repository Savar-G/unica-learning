// The private files that prepare one reference level for Unica: the topic map, the ladders, the list of missing pages
// and methods, and the map of question forms against the B2 shapes. Each file is checked against the page records and
// the method records again, so a stale or hand-edited report stops.

import type { GapHint, StepFeatures } from "@/lib/reference-method/types";

// A Unica level has twenty topics of ten sheets. A sheet has a front (a) and a back (b).
export const TOPICS_PER_LEVEL = 20;
export const SHEETS_PER_TOPIC = 10;
export const SIDES = ["a", "b"] as const;
export type Side = (typeof SIDES)[number];
export const PAGES_PER_TOPIC = SHEETS_PER_TOPIC * SIDES.length;
export const LINES_PER_LEVEL = TOPICS_PER_LEVEL * PAGES_PER_TOPIC;

export interface LevelKey {
  source: string;
  level: string;
  // The Unica level number that makes the topic codes, for example "3" for "3-1".
  unicaLevel: string;
}

export interface TopicMapEntry {
  topic: number;
  code: string;
  title: string;
  stdTimeMin: [number, number] | "not_stated";
  unicaPages: [number, number];
  sheets: number;
  // The sheets of the reference that the topic holds: from the contents chart, or ten sheets in order when the chart
  // prints no range. Every photographed page of the topic must be inside them.
  referenceSheets: [number, number];
  referenceSheetsFrom: "contents" | "ten_in_order";
  // Pages with a photo and facts that a person can trust (not machine_read).
  photographed: string[];
  // Pages with a photo whose facts are not used (a machine_read record, or one that no title places): no line may cite them.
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
  // The teaching step of this side.
  step: string;
  kind: LineKind;
  cites: string[];
  sameTopicOnly: boolean;
  // The evidence for an observed or interpolated line, or the reason for a Unica choice.
  reason: string;
  // A back side without a photo only: no example, less support than its front, and review at the top of the page.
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
  // The topic is a review of an earlier level: its worked-example gaps may be skipped if Cedric confirms.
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

// Identifies an approved Unica example without publishing the review material.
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

// A step with no method of the records that an approved Unica worked example fills.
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
  // Only when the level has worked-examples.json.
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
  // What the shape read from the print of the question, or why it refused it.
  result: "prints" | "refuses" | "wrong_answer";
}

export interface QuestionForm {
  form: string;
  features: StepFeatures | "not_stated";
  status: FormStatus;
  shape: string | null;
  // Plain words: what the shape prints, or what the reference needs that no shape prints.
  reason: string;
  items: number;
  pages: string[];
  // Up to three printed questions, as "page n".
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
