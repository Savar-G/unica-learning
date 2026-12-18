import type { OperationKind, PatternShape, Place, QuestionPackage, Relation } from "./question-package";
import type { TemplateSource } from "./question-package-template";
import type { StepTemplate, TemplateDifficulty } from "./workbook-curriculum";
import type { StepDeclaration, StepReference } from "./workbook-print-contract";
import type approvedSkills from "./workbook-approved-skills.json";

export const GENERATED_FORMATS = [
  "write-number", "show-work", "two-ways", "tick-and-number", "spot-the-error", "number-line",
  "places", "order", "compare", "sequence", "count", "pattern", "relation",
  "written-reason", "draw",
] as const;

export type GeneratedFormat = (typeof GENERATED_FORMATS)[number];

export const FIGURE_KINDS = ["dots", "ten-frame", "number-line", "base-ten", "array"] as const;

export type FigureKind = (typeof FIGURE_KINDS)[number];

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

export interface AiOperation {
  kind: OperationKind;
  operands: AiValue[];
  expression: string | null;
  unit: string | null;
  denominator: number | null;
  values: { name: string; value: number }[];
}

export interface AiItem {
  slot: string;
  skill: string;
  difficulty: 1 | 2 | 3;
  text: string;
  format: GeneratedFormat;
  operation: AiOperation | null;
  wrongAnswers: { value: AiValue; cause: string; description: string; step: string | null }[];
  easier: { text: string; operation: AiOperation } | null;
  shownWrong: number | null;
  figure: FigureKind | null;
  numbers: AiValue[];
  places: Place[] | null;
  direction: "up" | "down" | null;
  sequence: { start: AiValue; step: AiValue; terms: number; blanks: number[] } | null;
  pattern: { core: PatternShape[]; shapes: number; blank: number } | null;
  relation: { kind: Relation; to: number[]; labels: string[] } | null;
  figureShows: "part" | "total" | null;
  name: string | null;
  thing: string | null;
}

export type QuestionCheck =
  | { status: "checked" }
  | { status: "not-checked"; reason: string }
  | { status: "failed"; reason: string };

export interface BuiltQuestion {
  check: QuestionCheck;
  package: QuestionPackage | null;
  stepIds: string[];
  stepDeclaration?: StepDeclaration;
  itemStep?: StepReference | null;
  itemStepReason?: string | null;
  wordings?: string[];
}

export type StepItemKind = "box" | "story" | "choice" | "spot" | "two-ways" | "sequence" | "mixed";

export interface StepTemplateRef {
  declaration?: StepDeclaration;
  skill: string;
  step: number;
  index: number;
  format: StepTemplate["format"];
  difficulty: TemplateDifficulty;
  kind: StepItemKind;
  source: TemplateSource;
  answer: string;
  choices?: string[];
  shown?: string;
  terms?: (number | null)[];
  seqStep?: number;
  frame: string;
  drill: boolean;
  rank: number;
  bounds: { min: number; max: number } | null;
  hardest: boolean;
  challengeTemplates?: number;
  reserved?: boolean;
}

export type QuestionType = keyof typeof approvedSkills | "template";

export interface ItemDayRange { min: number; max: number; pictures: boolean; help: "full" | "partial" | "none" }

export interface ItemPlan {
  type: QuestionType;
  source: "code" | "story" | "explain";
  item: AiItem;
  numbers: number[];
  dayRange: ItemDayRange;
  textBudget?: { lines: number; perLine: number; characters: number };
  template?: StepTemplateRef;
}
