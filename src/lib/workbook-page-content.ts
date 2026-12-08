import type { PartKind } from "./workbook-plan-data";

/** The named slots of a day page (DESIGN.md sections 4 and 7). */
export const SLOTS = [
  "warm-up", "fix-it", "in-your-head", "remember-these", "try-first", "worked-example", "now-you", "spot-the-error",
  "watch-one", "finish-these", "on-your-own", "practice-row", "solve-it-two-ways", "word-problems", "how-do-you-know",
  "reminder", "unit-b-practice", "mixed-set", "picture-stories", "friday-5", "challenge", "math-in-the-world",
  "show-what-you-know", "level-test", "unit-check", "mini-test", "already-know-it",
] as const;

export type SlotName = (typeof SLOTS)[number];

/** A picture drawn by code from data, never an image (DESIGN.md section 4, visual models). */
export type Figure =
  /** Dots in groups; the last `takenAway` dots are crossed out. */
  | { kind: "dots"; groups: number[]; takenAway?: number }
  /**
   * One ten-frame, or two when more than 10 are filled. `parts` (round 6): the counters of each part in turn, each part
   * its own colour ("2 and 6": 2 orange, then 6 blue), adding up to `filled`; absent, every counter one colour.
   */
  | { kind: "ten-frame"; filled: number; parts?: number[]; frames?: number }
  | { kind: "number-line"; from: number; to: number; step: number; hops: [number, number][] }
  | { kind: "blocks"; hundreds?: number; tens: number; ones: number }
  | { kind: "array"; rows: number; columns: number }
  /** A repeating pattern of `length` shapes; the shape at `blank` (from 0) is an empty box to fill. */
  | { kind: "pattern"; core: string[]; length: number; blank: number };

/**
 * A worked line: plain text, with the given or worked numbers the child reads in blue between [ and ]
 * ("1 × [36] = 36").
 */
export type WorkedLine = string;

/**
 * A short teaching strip above a block's questions, printed the first time the book uses a method pair or a term
 * (src/lib/workbook-taught.ts, #1214): "Use 2 ways" with one question worked both ways, or "Words to know".
 */
export interface Intro {
  kind: "methods" | "terms";
  /** What the book's ledger records as shown: the method pair's key, or the term ids. */
  ids: string[];
  /** methods: the example question, worked two ways. */
  question?: string;
  methods?: { label: string; lines: WorkedLine[] }[];
  /** terms: each word and what it means. */
  terms?: { term: string; meaning: string }[];
}

/** One slot's content on a page. Which fields a slot reads is in the template; the rest are left out. */
export interface Block {
  /** The curriculum step a worked-example or Watch one panel teaches ("6.13-classify-angles#2"). */
  step?: string;
  /** Teaching strips printed above the block's questions. */
  intro?: Intro[];
  /** L1/G1 contract: copy PlannedPart.extra to every block of that part. */
  extra?: boolean;
  slot: SlotName;
  /** The questions in the slot, by their number on the page, in reading order. */
  items: number[];
  /** A panel or row label: "FACTOR PAIRS OF 24", "TWO DIGITS". */
  label?: string;
  /** The first question of the block that reviews an earlier step: from it on, the block prints under "Remember these". */
  reviewFrom?: number;
  /** A line beside the slot's chip: "Do as many as you can.", "Tick + or −, then write the answer.". */
  note?: string;
  /** Worked lines: Watch one, a reminder, the wrong work of Spot the error. */
  lines?: WorkedLine[];
  /** A worked example solved two ways (Method 1, Method 2). */
  methods?: { label: string; lines: WorkedLine[] }[];
  /** The worked example's or reminder's figure, beside "What's going on". */
  figure?: Figure;
  /** "What's going on": one to three sentences. */
  explain?: string;
  /** Per item: the given start of a Finish these item, in blue, or null. */
  hints?: (WorkedLine | null)[];
  /** Per item: its picture (a word problem's dots, a picture story), or null. */
  figures?: (Figure | null)[];
  /** Math in the world's info cards ("EDGING", "$4 per metre"). */
  info?: { label: string; value: string }[];
  /** Spot the error: whose work it is ("Sam"). */
  who?: string;
  /**
   * Questions of the slot that failed with no package to print (#363): the template prints a red placeholder with the
   * number and the reason in their place, so a missing question is never silent. Only a draft for review has them.
   */
  missing?: { number: number; reason: string }[];
}

/** A day page's content: its header and its slots. */
export interface DayContent {
  kind: "day";
  /** L1/G1 contract: copy PlannedDay.time.target when personal.adjustments.requiredMinutes is non-null.
   * Leave absent without a required-time budget, so the previous time gate stays unchanged. */
  requiredTimeTarget?: number;
  extraPractice?: boolean;
  consistentLayout?: boolean;
  fillingComplete?: boolean;
  /** Filling stopped at the day's time limit: the page is at its maximum, and its gaps may spread. */
  timeLimited?: boolean;
  /** No further question could be added: the page's rows grow to fill it. */
  atMaximum?: boolean;
  /** Extra row spacing, capped at 48 px by the measured capacity pass. */
  extraGap?: number;
  /** The printed page ID (D-187). */
  id: string;
  level: number;
  day: number;
  /** Its place in the day, from 1, and the day's page count. */
  page: number;
  pages: number;
  /** The page's topic ("Factors and factor pairs"): kept for the plan, no longer printed in the day label (D-201). */
  topic: string;
  title: string;
  subtitle: string;
  /** "For the grown-up: ..." under the title (parent-led and early New idea pages), or null. */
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
  /** The cover title in two lines; the second sits on the yellow highlight. */
  title: [string, string];
  /** "assessment" for workbook 1, "last-workbook" after. */
  madeFrom: "assessment" | "last-workbook";
  /** What the assessment (or the last workbook) showed: one sentence. */
  sentence: string;
  /** What this workbook does: four bullets. */
  bullets: string[];
  /** One sentence for the parent: what to ask the child to show them this fortnight. */
  parentLine: string;
  pagesADay: number;
  minutes: { min: number; max: number };
}

export interface PlanRow {
  /** L1 writes these from the generated day so a separately printed plan keeps its estimate. */
  requiredMinutes?: number;
  extra?: boolean;
  day: number;
  /** Unit A's topic, and Unit B's (or what the day does instead) under it. */
  topic: string;
  second: string;
  /** The book pages of the day. */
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

/** A slot to fill on a planned page: its name, the planned part it comes from (its index on the page) and its items. */
export interface PlannedSlot {
  slot: SlotName;
  part: number;
  items: number;
}

/** Planned items a page leaves out: the part, how many it asked for, how many the page placed, and why. */
export interface Omission {
  /** The part's index on the planned page, and its kind. */
  part: number;
  kind: PartKind;
  requested: number;
  placed: number;
  reason: string;
  /** Left out to keep the day's time estimate under 30 minutes, above the page's adopted count: reported, not a loss. */
  time?: true;
}
