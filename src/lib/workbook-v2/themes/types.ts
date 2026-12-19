import type { Notation } from "../notation";
import type { StoryExpr } from "./fraction-story";

export interface WordForms { one: string; many: string; article?: "a" | "an" }

export interface NumberRange { min: number; max: number }

export interface SlotRange extends NumberRange { multipleOf: number }

export interface Scenario {
  id: string;
  interest: string;
  kind: string;
  place: string;
  container: WordForms;
  thing: WordForms;
  verb: string;
  unit: WordForms;
  quantityLimits: Readonly<Record<string, NumberRange>>;
  words?: Readonly<Record<string, WordForms>>;
}

export interface Coin { id: string; one: string; many: string; cents: number }

export interface RegionPack {
  id: string;
  units: Readonly<Record<string, WordForms>>;
  coins: { rounding: string; list: readonly Coin[] };
  spelling: Readonly<Record<string, string>>;
}

export interface PhrasingToken { kind: "word" | "math"; text: string; notation?: Notation }
export interface Phrasing { id: string; tokens: readonly PhrasingToken[] }

export interface StoryWorked { unknown: string; lines: readonly string[] }

export interface DefinedQuestion {
  id: string;
  scenarioKind: string;
  regions: readonly string[] | null;
  slots: Readonly<Record<string, SlotRange>>;
  unit: string;
  solver: StoryExpr;
  difficulty: number;
  phrasings: readonly Phrasing[];
  worked?: StoryWorked;
}

export interface StoryBank {
  defaultRegion: string;
  questions: ReadonlyMap<string, DefinedQuestion>;
  scenarios: readonly Scenario[];
  packs: ReadonlyMap<string, RegionPack>;
}

export interface StoryChoice { interest: string; region: string }

export const DEFAULT_INTEREST = "default";
