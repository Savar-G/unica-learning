import { faceTokenText, tokenText, type Face } from "../../contract";
import { valueOf } from "../../shapes/fraction-read";
import { slashStoryFractions } from "../../themes/solver";

export function readableFace(face: Face): string {
  switch (face.kind) {
    case "column": return `${face.top} ${face.sign} ${face.bottom}`;
    case "story": return face.tokens.map(tokenText).join(" ");
    case "fields":
    case "figure": return face.prompt;
    case "bracket": return `${face.outside}) ${face.inside}`;
    default: return face.tokens.map(token => "blank" in token ? "□" : faceTokenText(token)).join(" ");
  }
}

export const normalizeMath = (value: string) => slashStoryFractions(value).replaceAll("⁄", "/")
  .replace(/[−–]/g, "-").replace(/[\u00a0\u202f\u2007]+/g, " ").replace(/(?<=\d) {2,}(?=\d+\/\d+)/g, " ")
  .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/\s*\/\s*/g, "/").trim();

const numberPattern = /(?<![\d/])(?:\d+ +\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)(?![\d/])/g;
export const numbers = (value: string) => normalizeMath(value).match(numberPattern) ?? [];
export const valueKey = (number: string) => {
  const exact = valueOf(number);
  return exact ? `${exact.top}/${exact.bottom}` : number;
};
export function magnitude(number: string): number {
  const exact = valueOf(number);
  return exact ? Number(exact.top) / Number(exact.bottom) : Number.NaN;
}
export function arithmeticRun(values: readonly number[]): boolean {
  if (values.length < 3 || values.some(value => !Number.isFinite(value))) return false;
  const difference = values[1] - values[0];
  return Math.abs(difference) > 1e-8 && values.slice(2).every((value, i) => Math.abs(value - values[i + 1] - difference) < 1e-8);
}
export function groupCount(text: string): { count: number; depth: number } {
  let count = 0, depth = 0, current = 0;
  for (const char of text) {
    if (char === "(") {
      current++;
      if (current === 1) count++;
      depth = Math.max(depth, current);
    } else if (char === ")" && current > 0) current--;
  }
  return { count, depth };
}
