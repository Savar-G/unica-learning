import type { SnapshotSheet } from "../bank/snapshot";
import { faceTokenText, tokenText, type Face } from "../contract";
import { lcm } from "../shapes/fraction";
import type { StoryQuestion } from "../shapes/story";
import { levelFiveDenominatorCap } from "./level-five-denominators";

const topicProfiles = new Map<string, number>([["5", 24]]);
const fractionDenominators = /[/⁄]\s*([1-9]\d*)/g;

export function commonDenominatorLimit(sheet: SnapshotSheet): number {
  const profile = sheet.topic.code.slice(0, sheet.topic.code.lastIndexOf("-"));
  const source = sheet.topic.code === "5-5" && sheet.firstPage >= 91
    ? levelFiveDenominatorCap(sheet.topic.code, sheet.firstPage, "frac.add") : undefined;
  return Math.min(source ?? topicProfiles.get(profile) ?? Number.MAX_SAFE_INTEGER,
    sheet.maxCommonDenominator ?? Number.MAX_SAFE_INTEGER);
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

export function commonDenominatorProblem(sheet: SnapshotSheet, denominator: number | undefined): string | null {
  const limit = commonDenominatorLimit(sheet);
  return denominator !== undefined && denominator > limit
    ? `has least common denominator ${denominator}; this workbook caps it at ${limit}` : null;
}
