import type { SkillMapGrade, Strand } from "@/lib/assessment";

export type CurriculumKey = "bc";

export type LevelId = `U${number}`;

export interface Range {
  min: number;
  max: number;
}

export interface CurriculumLevel {
  curriculum: CurriculumKey;
  id: LevelId;
  number: number;
  title: string;
  topics: string;
  band: "early" | "middle" | "upper";
  units: readonly string[];
  pagesPerDay: Range;
  lead: "parent-led" | "parent-supported" | "child-led";
  dailyMinutes: Range;
  practicePageMinutes: number;
  levelTestMinutes: Range;
  reviewShare: number;
  skillPages: number;
  workbooks: number;
  schoolGrade: SkillMapGrade;
}

export interface CurriculumUnit {
  curriculum: CurriculumKey;
  code: string;
  text: string;
  strand: Strand;
  level: LevelId;
}

export type Importance = "core" | "standard" | "minor";
export const DELIVERIES = ["new-step", "warm-up", "activity", "parent-checked"] as const;
export type Delivery = (typeof DELIVERIES)[number];
export const RESPONSE_TYPES = [
  "write-number",
  "circle",
  "match",
  "colour-or-shade",
  "draw",
  "number-line",
  "fill-table",
  "show-work",
  "write-words",
  "hands-on",
] as const;
export type ResponseType = (typeof RESPONSE_TYPES)[number];
export const SCORABLE = ["yes", "partly", "no"] as const;
export type Scorable = (typeof SCORABLE)[number];

export interface CurriculumSkill {
  curriculum: CurriculumKey;
  id: string;
  text: string;
  level: LevelId;
  unit: string;
  order: number;
  position: string;
  importance: Importance;
  difficulty: 1 | 2 | 3;
  delivery: Delivery;
  response: ResponseType;
  scorable: Scorable;
  pages: number;
  requires: readonly string[];
}

export interface WatchOutPair {
  wrong: string;
  fix: string;
  verified?: boolean;
  verifierModel?: string;
  verificationHash?: string;
}

export interface ExpectedMistake {
  answer: string;
  why: string;
  kind: "careless" | "conceptual";
  misconception: string | null;
  watchOut?: WatchOutPair;
}

export type TemplateDifficulty = "easy" | "medium" | "hard";
export type SlotValue = number | string;
export interface NumberRange extends Range {
  decimal_places?: number;
  values?: readonly number[];
}
export type NumberDomain = NumberRange | readonly SlotValue[];
export interface StepTemplate {
  format: "bare" | "missing" | "true-false" | "choose" | "story" | "explain" | "compare" | "picture";
  difficulty: TemplateDifficulty;
  text: string;
  answer: string;
  slots: Readonly<Record<string, string | NumberDomain>>;
  check?: string;
  derived?: Readonly<Record<string, string>> | null;
}
export interface TemplateContexts {
  _note?: string;
  people: readonly { name: string; they: string; them: string; their: string }[];
  things: readonly string[];
  animals: readonly string[];
  foods: readonly string[];
  places: readonly string[];
  containers: readonly string[];
  units_length: readonly string[];
  units_mass: readonly string[];
  units_capacity: readonly string[];
  money: { currency: string; coins: readonly number[]; bills: readonly number[] };
}
export interface StepProgressions {
  curriculum: CurriculumKey;
  format: string;
  contexts: TemplateContexts;
  steps: readonly CurriculumStep[];
}

export interface CurriculumStep {
  curriculum: CurriculumKey;
  skill: string;
  number: number;
  position: string;
  name: string;
  change: string;
  rules: string;
  example: { problem: string; answer: string };
  pages: number;
  representation: string;
  mistakes: readonly ExpectedMistake[];
  spotTheError: { wrong: string; fix: string };
  arithmetic: "checked" | "none";
  numbers?: Readonly<Record<string, NumberDomain>>;
  regrouping?: boolean;
  values?: readonly SlotValue[];
  practice?: readonly { problem: string; answer: string; difficulty: TemplateDifficulty }[];
  templates?: readonly StepTemplate[];
  calibration?: { result: "matches" | "adjusted"; checkedAgainst: string; note: string; bcScope: string };
}

export interface GradeBudget {
  schoolGrade: SkillMapGrade;
  skillPages: number;
  workbooks: number;
}

export interface CurriculumData {
  key: CurriculumKey;
  levels: readonly CurriculumLevel[];
  units: readonly CurriculumUnit[];
  skills: readonly CurriculumSkill[];
  steps: readonly CurriculumStep[];
  grades: readonly GradeBudget[];
  contexts?: TemplateContexts;
}
