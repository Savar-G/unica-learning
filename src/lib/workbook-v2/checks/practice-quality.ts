import { faceTokenText, tokenText, type Answer, type Face } from "../contract";
import { isSame, valueOf } from "../shapes/fraction-read";
import { lcm } from "../shapes/fraction";

export const PRACTICE_RULES = ["bounded-denominators", "negative-addends", "nonzero-result", "different-fraction-parts", "distinct-answer"] as const;
export type PracticeRule = (typeof PRACTICE_RULES)[number];

export function practicePrompt(face: Face): string {
  if (face.kind === "equation") return face.tokens.flatMap(token => "blank" in token ? [] : [faceTokenText(token)]).join(" ");
  if (face.kind === "fields") return [face.prompt, ...face.rows.map(row => row.label)].join(" ");
  return face.kind === "story" ? face.tokens.map(tokenText).join(" ") : "";
}

function fractions(text: string): [number, number][] {
  return [...text.matchAll(/(\d+)\s*[/⁄]\s*(\d+)/g)].map(([, top, bottom]) => [Number(top), Number(bottom)]);
}

export function practiceProblems(face: Face, answer: Answer, rules: readonly PracticeRule[]): string[] {
  const printed = practicePrompt(face).replaceAll("−", "-");
  const sources = fractions(printed);
  const results = answer.parts.flatMap(part => fractions(part.value));
  return rules.flatMap(rule => {
    switch (rule) {
      case "distinct-answer":
        return answer.parts.some(part => answerPrinted(printed, part.value)) ? ["the answer must differ from the values printed in the question"] : [];
      case "bounded-denominators":
        return sources.reduce((common, [, d]) => lcm(common, d), 1) >= 100 || results.some(([, d]) => d >= 100)
          ? ["common and answer denominators must be below 100"] : [];
      case "negative-addends":
        return /^\(-\d+\)\s*\+\s*\(-\d+\)/.test(printed) ? [] : ["same-sign addition must use two negative addends"];
      case "nonzero-result":
        return answer.parts.some(part => part.value === "0") ? ["the result must be nonzero"] : [];
      case "different-fraction-parts":
        return sources.length >= 2 && sources[0][0] * sources[1][1] === sources[1][0] * sources[0][1]
          ? ["the proper and mixed number must have different fraction parts"] : [];
    }
  });
}

const quantities = /(?<![\d/])(?:-?(?:\d+ +)?\d+ *\/ *\d+|-?(?:\d*\.\d+|\d+))(?![\d/])/g;
const normalize = (text: string) => text.replace(/[½¼¾]/g, glyph => ({ "½": "1/2", "¼": "1/4", "¾": "3/4" })[glyph] ?? glyph).replaceAll("⁄", "/").replace(/[−–]/g, "-")
  .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/\s+/g, " ").trim();

function answerPrinted(prompt: string, answer: string): boolean {
  const wanted = normalize(answer);
  const exact = valueOf(wanted);
  if (exact) return [...normalize(prompt).matchAll(quantities)].some(([found]) => {
    const rendered = valueOf(found.replace(/ *\/ */g, "/"));
    return rendered !== null && isSame(exact, rendered);
  });
  if (!wanted || !/[\p{L}\p{N}]/u.test(wanted)) return false;
  const escaped = wanted.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(normalize(prompt));
}

export function similarPracticePrompts(first: string, second: string): boolean {
  const a = normalize(first), b = normalize(second);
  if (a === b) return true;
  if (a.length !== b.length) return false;
  const at = a.split("").findIndex((value, index) => value !== b[index]);
  if (!/\d/.test(a[at]) || !/\d/.test(b[at])) return false;
  const rest = a.slice(at + 1);
  return rest === b.slice(at + 1) && !/^(?:\d|\.\d| *\/ *\d)/.test(rest);
}
