import type { OperationKind, PatternShape, Place, QuestionPackage, Relation } from "./question-package";
import type { TemplateSource } from "./question-package-template";
import type { StepTemplate, TemplateDifficulty } from "./workbook-curriculum";
import type { StepDeclaration, StepReference } from "./workbook-print-contract";
import type approvedSkills from "./workbook-approved-skills.json";

/** The item formats the generator builds. */
export const GENERATED_FORMATS = [
  "write-number", "show-work", "two-ways", "tick-and-number", "spot-the-error", "number-line",
  "places", "order", "compare", "sequence", "count", "pattern", "relation",
  "written-reason", "draw",
] as const;

export type GeneratedFormat = (typeof GENERATED_FORMATS)[number];

/** The figure kinds the AI may name; code draws each from numbers (a pattern figure comes with the pattern format). */
export const FIGURE_KINDS = ["dots", "ten-frame", "number-line", "base-ten", "array"] as const;

export type FigureKind = (typeof FIGURE_KINDS)[number];

/** A value as the AI writes it: every field present, null where it does not apply. */
export interface AiValue {
  type: "number" | "fraction" | "mixed" | "quantity" | "compound" | "time" | "text";
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  whole: number | null;
  unit: string | null;
  hours: number | null;
  minutes: number | null;
  period: "a.m." | "p.m." | null;
  parts: { value: number; unit: string }[];
  text: string | null;
}

/** An operation as the AI writes it. */
export interface AiOperation {
  kind: OperationKind;
  /** The numbers or amounts, in order; empty for evaluate and solve. */
  operands: AiValue[];
  /** The expression (evaluate) or equation (solve); else null. */
  expression: string | null;
  /** The unit the answer must be in (convert; amounts and elapsed time when the question asks for one), else null. */
  unit: string | null;
  /** The new denominator of fraction-equivalent, else null. */
  denominator: number | null;
  /** The values of the unknowns of evaluate; else empty. */
  values: { name: string; value: number }[];
}

/** One question slot as the AI fills it. */
export interface AiItem {
  /** The slot id the plan gave. */
  slot: string;
  /** One of the slot's skill ids. */
  skill: string;
  difficulty: 1 | 2 | 3;
  /** The question as the child reads it. */
  text: string;
  format: GeneratedFormat;
  operation: AiOperation | null;
  wrongAnswers: { value: AiValue; cause: string; description: string; step: string | null }[];
  easier: { text: string; operation: AiOperation } | null;
  /** Spot the error: the index of the wrong answer the page shows as Sam's work; else null. */
  shownWrong: number | null;
  /** The picture the child reads, as a kind only: code draws its numbers. Null: no picture. */
  figure: FigureKind | null;
  /**
   * The numbers of a format with no operation: places, the one number; order, the numbers; compare, the two numbers;
   * count, the picture's counts (dots: each group; ten-frame: each part; base-ten: hundreds, tens, ones; array: rows,
   * columns). Else empty.
   */
  numbers: AiValue[];
  /** Places: the places to ask, or null for every place of the number. */
  places: Place[] | null;
  /** Order: up (least to greatest) or down; else null. */
  direction: "up" | "down" | null;
  /** Sequence: the first term, the step, how many terms, and which terms (from 0) are blanks; else null. */
  sequence: { start: AiValue; step: AiValue; terms: number; blanks: number[] } | null;
  /** Pattern: the core that repeats, how many shapes are shown, and which one (from 0) is the blank; else null. */
  pattern: { core: PatternShape[]; shapes: number; blank: number } | null;
  /**
   * Relation (#380): which relation in words the child circles, its benchmarks and, for more and fewer, a label for each
   * of the two numbers (in `numbers`); code writes the choices and the answer. Else null.
   */
  relation: { kind: Relation; to: number[]; labels: string[] } | null;
  /** A picture of a missing part shows the part given or the total (#380); null for any other picture. */
  figureShows: "part" | "total" | null;
  /** The person code's wording names, one of the names code offers (round 7); null for code's choice. */
  name: string | null;
  /** The thing code's wording counts, one of the things code offers (round 7); null for code's choice. */
  thing: string | null;
}

/** Code's verdict on one question: checked, "not checked by code" with why, or failed with why. */
export type QuestionCheck =
  | { status: "checked" }
  | { status: "not-checked"; reason: string }
  | { status: "failed"; reason: string };

export interface BuiltQuestion {
  check: QuestionCheck;
  /** The package, when code could build one (also for a failed check, for the reviewer); else null. */
  package: QuestionPackage | null;
  /** The worked step ids of the AI's operation, when it is valid: the names a wrong answer's step may use. */
  stepIds: string[];
  /** Only a step-specific builder can declare the step it was asked to build. */
  stepDeclaration?: StepDeclaration;
  itemStep?: StepReference | null;
  itemStepReason?: string | null;
  /**
   * Code's sound wordings of the question, when code writes its text (round 7): the printed one first, then the others
   * the generator may print instead (so a page never asks one shape twice).
   */
  wordings?: string[];
}

/** How the question is answered on the page. */
export type StepItemKind = "box" | "story" | "choice" | "spot" | "two-ways" | "sequence" | "mixed";

/** The template a question was filled from: its step, its place in the step's templates and what code sampled. */
export interface StepTemplateRef {
  /** The template factory was asked to build this exact curriculum step. */
  declaration?: StepDeclaration;
  skill: string;
  step: number;
  /** 0-based place in the step's `templates`. */
  index: number;
  format: StepTemplate["format"];
  difficulty: TemplateDifficulty;
  kind: StepItemKind;
  source: TemplateSource;
  /** The key as the filler wrote it. */
  answer: string;
  /** The choices a circle item offers. */
  choices?: string[];
  /** Spot the error: the wrong answer Sam's work shows. */
  shown?: string;
  /** A count with blanks (#489, the U4 review): its terms in order, null for each blank, and its step. */
  terms?: (number | null)[];
  seqStep?: number;
  /** The sentence frame: the template's text with its numbers and names taken out, its context words kept. */
  frame: string;
  /** A drill (bare numbers, a missing number, a comparison) rather than a sentence frame. */
  drill: boolean;
  /** The step's place in the curriculum's progression (stepRank): the progression check compares days by it. */
  rank: number;
  /** The least and most number the step's ranges allow (the range check). */
  bounds: { min: number; max: number } | null;
  /** Of the step's templates that print here, none is harder. */
  hardest: boolean;
  /** How many templates the step keeps for its Challenge (its hardest with a number to work out). */
  challengeTemplates?: number;
  /** This template is one the step keeps for its Challenge. */
  reserved?: boolean;
}

/** An approved hand-built type, or "template": a question filled from its step's templates (#489). */
export type QuestionType = keyof typeof approvedSkills | "template";

export interface ItemDayRange { min: number; max: number; pictures: boolean; help: "full" | "partial" | "none" }

export interface ItemPlan {
  type: QuestionType;
  source: "code" | "story" | "explain";
  item: AiItem;
  /** The exact multiset of numbers that the story must print, including duplicates. */
  numbers: number[];
  dayRange: ItemDayRange;
  textBudget?: { lines: number; perLine: number; characters: number };
  /** #489: the step template the item was filled from; absent on a hand-built item. */
  template?: StepTemplateRef;
}
