import { faceTokenText, tokenText, type Answer, type Face } from "../contract";
import { lcm } from "../shapes/fraction";

export const PRACTICE_RULES = ["bounded-denominators", "negative-addends", "nonzero-result", "different-fraction-parts"] as const;
export type PracticeRule = (typeof PRACTICE_RULES)[number];

function prompt(face: Face): string {
  if (face.kind === "equation") return face.tokens.flatMap(token => "blank" in token ? [] : [faceTokenText(token)]).join(" ");
  if (face.kind === "fields") return [face.prompt, ...face.rows.map(row => row.label)].join(" ");
  return face.kind === "story" ? face.tokens.map(tokenText).join(" ") : "";
}

function fractions(text: string): [number, number][] {
  return [...text.matchAll(/(\d+)\s*[/⁄]\s*(\d+)/g)].map(([, top, bottom]) => [Number(top), Number(bottom)]);
}

/** Checks the actual printed-form operands and the exact answer. Every bank can opt into the same rules. */
export function practiceProblems(face: Face, answer: Answer, rules: readonly PracticeRule[]): string[] {
  const printed = prompt(face).replaceAll("−", "-");
  const sources = fractions(printed);
  const results = answer.parts.flatMap(part => fractions(part.value));
  return rules.flatMap(rule => {
    switch (rule) {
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
