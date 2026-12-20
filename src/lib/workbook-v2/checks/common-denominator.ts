import type { SnapshotSheet, SnapshotSide } from "../bank/snapshot";
import { faceTokenText, tokenText, type Face } from "../contract";
import { lcm } from "../shapes/fraction";
import type { StoryQuestion } from "../shapes/story";
import { levelFiveDenominatorCap } from "./level-five-denominators";

const planCaps = new Map<string, readonly number[]>([
  ["5-6", [30, 30, 30, 30, 36, 36, 36, 36, 36, 36]],
  ["5-7", [30, 30, 30, 30, 30, 36, 36, 36, 36, 36]],
  ["5-8", [24, 24, 24, 24, 24, 24, 36, 36, 36, 24]],
  ["5-9", [36, 36, 36, 36, 36, 36, 36, 36, 36, 36]],
  ["5-10", [24, 60, 60, 60, 60, 60, 60, 60, 60, 60]],
  ["5-11", [24, 24, 24, 24, 24, 24, 36, 36, 36, 24]],
  ["5-13", [24, 24, 24, 24, 24, 24, 24, 36, 36, 24]],
  ["5-14", [24, 24, 24, 24, 24, 36, 36, 36, 36, 24]],
]);
const fractionDenominators = /[/⁄]\s*([1-9]\d*)/g;

export function commonDenominatorLimit(sheet: SnapshotSheet, side?: SnapshotSide): number {
  const { topic: { code }, maxCommonDenominator } = sheet;
  const firstPage = side?.exampleSource?.firstPage ?? sheet.firstPage;
  const sheetIndex = Math.floor((firstPage - 1) / 2) % 10;
  const planLimit = planCaps.get(code)?.[sheetIndex];
  const sourceLimit = planLimit !== undefined || (code === "5-5" && firstPage >= 91)
    ? levelFiveDenominatorCap(code, firstPage, "frac.add") : undefined;
  const defaultLimit = code.slice(0, code.lastIndexOf("-")) === "5" ? 24 : Number.MAX_SAFE_INTEGER;
  return Math.min(planLimit ?? sourceLimit ?? defaultLimit, sourceLimit ?? Number.MAX_SAFE_INTEGER,
    maxCommonDenominator ?? Number.MAX_SAFE_INTEGER);
}

export function commonDenominator(face: Face, question?: unknown): number | undefined {
  let terms: string;
  if (face.kind === "equation") {
    terms = face.tokens.map(token => "blank" in token ? "" : faceTokenText(token)).join(" ").split("=", 1)[0];
    if (!/[+−-]/.test(terms) || /[×÷]/.test(terms)) return undefined;
  } else if (face.kind === "story") {
    const solver = (question as Partial<StoryQuestion> | null | undefined)?.solver;
    if (solver && !("fractionSum" in solver) && !("rational" in solver && /[+−-]/.test(solver.rational.formula))) return undefined;
    terms = face.tokens.map(tokenText).join(" ");
  } else return undefined;
  const denominators = [...terms.matchAll(fractionDenominators)].map(match => Number(match[1]));
  return denominators.length ? denominators.reduce(lcm, 1) : undefined;
}

export function commonDenominatorProblem(sheet: SnapshotSheet, denominator: number | undefined, side?: SnapshotSide): string | null {
  const limit = commonDenominatorLimit(sheet, side);
  return denominator !== undefined && denominator > limit
    ? `has least common denominator ${denominator}; this workbook caps it at ${limit}` : null;
}
