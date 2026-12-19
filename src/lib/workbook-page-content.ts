import type { PartKind } from "./workbook-plan-data";

export const SLOTS = [
  "warm-up", "fix-it", "in-your-head", "remember-these", "try-first", "worked-example", "now-you", "spot-the-error",
  "watch-one", "finish-these", "on-your-own", "practice-row", "solve-it-two-ways", "word-problems", "how-do-you-know",
  "reminder", "unit-b-practice", "mixed-set", "picture-stories", "friday-5", "challenge", "math-in-the-world",
  "show-what-you-know", "level-test", "unit-check", "mini-test", "already-know-it",
] as const;

export type SlotName = (typeof SLOTS)[number];

export type Figure =
  | { kind: "dots"; groups: number[]; takenAway?: number }
  | { kind: "ten-frame"; filled: number; parts?: number[]; frames?: number }
  | { kind: "number-line"; from: number; to: number; step: number; hops: [number, number][] }
  | { kind: "blocks"; hundreds?: number; tens: number; ones: number }
  | { kind: "array"; rows: number; columns: number }
  | { kind: "pattern"; core: string[]; length: number; blank: number };

export type WorkedLine = string;

export interface Intro {
  kind: "methods" | "terms";
  ids: string[];
  question?: string;
  methods?: { label: string; lines: WorkedLine[] }[];
  terms?: { term: string; meaning: string }[];
}

export interface Block {
  step?: string;
  intro?: Intro[];
  extra?: boolean;
  slot: SlotName;
  items: number[];
  label?: string;
  reviewFrom?: number;
  note?: string;
  lines?: WorkedLine[];
  methods?: { label: string; lines: WorkedLine[] }[];
  figure?: Figure;
  explain?: string;
  hints?: (WorkedLine | null)[];
  figures?: (Figure | null)[];
  info?: { label: string; value: string }[];
  who?: string;
  missing?: { number: number; reason: string }[];
}

export interface DayContent {
  kind: "day";
  requiredTimeTarget?: number;
  extraPractice?: boolean;
  consistentLayout?: boolean;
  fillingComplete?: boolean;
  timeLimited?: boolean;
  atMaximum?: boolean;
  extraGap?: number;
  id: string;
  level: number;
  day: number;
  page: number;
  pages: number;
  topic: string;
  title: string;
  subtitle: string;
  grownUp: string | null;
  blocks: Block[];
}

export interface CoverContent {
  kind: "cover";
  id: string;
  level: number;
  child: string;
  workbook: number;
  levelTitle: string;
  title: [string, string];
  madeFrom: "assessment" | "last-workbook";
  sentence: string;
  bullets: string[];
  parentLine: string;
  pagesADay: number;
  minutes: { min: number; max: number };
}

export interface PlanRow {
  requiredMinutes?: number;
  extra?: boolean;
  day: number;
  topic: string;
  second: string;
  pages: [number, number];
}

export interface HowPlanContent {
  kind: "how-plan";
  id: string;
  level: number;
  child: string;
  workbook: number;
  pagesADay: number;
  minutes: { min: number; max: number };
  rows: PlanRow[];
}

export interface BackCoverContent {
  kind: "back-cover";
  id: string;
  level: number;
}

export interface BlankContent {
  kind: "blank";
  id: string;
  level: number;
}

export type PageContent = DayContent | CoverContent | HowPlanContent | BackCoverContent | BlankContent;

export interface PlannedSlot {
  slot: SlotName;
  part: number;
  items: number;
}

export interface Omission {
  part: number;
  kind: PartKind;
  requested: number;
  placed: number;
  reason: string;
  time?: true;
}
