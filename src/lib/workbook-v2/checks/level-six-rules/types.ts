import type { BookItem, PageModel } from "../../contract";

export type Rule = `R${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`;
export type Region = "CA" | "US";
export type Bounds = [left: number, top: number, right: number, bottom: number];

export interface PrintedTextSpan { text: string; font: string; bounds: Bounds }
export interface PrintedLine {
  text: string;
  bounds: Bounds;
  spans?: PrintedTextSpan[];
  mixedNumbers?: { text: string; gap: number }[];
}
export interface PrintedEquals { x: number; baseline: number; advanceRight: number; inkRight?: number }
export interface PrintedOutline { bounds: Bounds; stroke: number }
export interface PrintedFace {
  page: number;
  lines: PrintedLine[];
  equals: PrintedEquals[];
  outlines: PrintedOutline[];
}
export interface RuleFace {
  model: PageModel;
  items: readonly BookItem[];
  printed: PrintedFace;
  ladder?: string;
  solution?: string;
}
export interface RuleHit {
  rule: Rule;
  code: string;
  page: number;
  topic: string;
  region: Region;
  detail: string;
  question?: number;
}
export type Report = (rule: Rule, code: string, detail: string, question?: number) => void;
