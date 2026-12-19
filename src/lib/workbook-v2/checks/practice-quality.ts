import { faceTokenText, tokenText, type Answer, type Face } from "../contract";
import { isSame, valueOf } from "../shapes/fraction-read";
import { lcm } from "../shapes/fraction";

export const PRACTICE_RULES = ["bounded-denominators", "nonzero-result", "positive-coefficient-result", "negative-addends", "different-fraction-parts", "distinct-answer", "level-seven-answer", "nontrivial-division", "nontrivial-arithmetic", "fractional-result"] as const;
export type PracticeRule = (typeof PRACTICE_RULES)[number];

export const LEVEL_SEVEN_DENOMINATOR_CAP = 60;

export function practicePrompt(face: Face): string {
  if (face.kind === "equation") return face.tokens.flatMap(token => "blank" in token ? [] : [faceTokenText(token)]).join(" ");
  if (face.kind === "fields") return [face.prompt, ...face.rows.map(row => row.label)].join(" ");
  return face.kind === "story" ? face.tokens.map(tokenText).join(" ") : "";
}

function fractions(text: string): [number, number][] {
  return [...text.matchAll(/(\d+)\s*[/⁄]\s*(\d+)(?![\d.])/g)].map(([, top, bottom]) => [Number(top), Number(bottom)]);
}

function denominators(text: string): number[] {
  return [...text.matchAll(/(?<=[\d)\p{L}])\s*[/⁄]\s*(\d+)/gu)].map(([, bottom]) => Number(bottom));
}

function commonDenominator(text: string): number {
  const written = denominators(text);
  const mixedCoefficientEquation = written.length > 0 && text.includes("=") && /\bx\b|\dx/.test(text);
  const decimals = mixedCoefficientEquation
    ? [...text.matchAll(/\d+\.\d+/g)].map(([decimal]) => Number(valueOf(decimal)?.bottom ?? 1))
    : [];
  return [...written, ...decimals].reduce((common, bottom) => common > LEVEL_SEVEN_DENOMINATOR_CAP
    ? common : lcm(common, bottom), 1);
}

function hasCancellingTerms(expression: string): boolean {
  const terms = expression.split(/ ([+-]) /);
  if (terms.length < 5) return false;
  const previous = new Set<string>();
  for (let i = 0; i < terms.length; i += 2) {
    const value = valueOf(terms[i]);
    if (!value || value.top === BigInt(0)) continue;
    const numerator = terms[i - 1] === "-" ? -value.top : value.top;
    if (previous.has(`${-numerator}/${value.bottom}`)) return true;
    previous.add(`${numerator}/${value.bottom}`);
  }
  return false;
}

function hasArithmeticShortcut(prompt: string): boolean {
  let shortcut = false;
  const abs = (value: bigint) => value < BigInt(0) ? -value : value;
  const expression = prompt.replace(/\s+=$/, "");
  valueOf(expression, true, (left, sign, right, result) => {
    const unit = (value: typeof left) => abs(value.top) === value.bottom;
    if (sign === "×" && (unit(left) || unit(right))) shortcut = true;
    if (sign === "÷" && (unit(right) || abs(left.top) * right.bottom === abs(right.top) * left.bottom)) shortcut = true;
    if ((sign === "+" || sign === "-") && result.top === BigInt(0)) shortcut = true;
  });
  if (shortcut) return true;
  const groups = [...expression.matchAll(/\(([^()]*)\)/g)].map(([, group]) => group);
  return groups.some(hasCancellingTerms) || !/[()]/.test(expression) && hasCancellingTerms(expression);
}

export function practiceProblems(face: Face, answer: Answer, rules: readonly PracticeRule[]): string[] {
  const printed = practicePrompt(face).replaceAll("−", "-");
  const source = [printed, ...answer.parts.filter(part => part.kind === "linear-model").map(part => part.value)].join(" ");
  const sources = fractions(source);
  const responses = answer.parts.filter(part => part.kind !== "linear-model").map(part => part.value);
  const results = answer.parts.filter(part => part.kind !== "linear-model").flatMap(part => fractions(part.value));
  return rules.flatMap(rule => {
    switch (rule) {
      case "distinct-answer":
        return answer.parts.some(part => answerPrinted(printed, part.value)) ? ["the answer must differ from the values printed in the question"] : [];
      case "bounded-denominators":
        return commonDenominator(source) > LEVEL_SEVEN_DENOMINATOR_CAP ||
          responses.some(value => denominators(value).some(d => d > LEVEL_SEVEN_DENOMINATOR_CAP))
          ? [`common and answer denominators must be at most ${LEVEL_SEVEN_DENOMINATOR_CAP}`] : [];
      case "level-seven-answer": {
        const decimals = [printed, ...answer.parts.map(part => part.value)].flatMap(value => [...value.matchAll(/(?<![\d.$])\d+\.(\d+)/g)]);
        return [
          ...(results.some(([top, bottom]) => valueOf(`${top}/${bottom}`)?.bottom !== BigInt(bottom))
            ? ["write fraction answers in simplest form"] : []),
          ...(decimals.some(([, digits]) => digits.length > 3) ? ["use at most three decimal places"] : []),
          ...(decimals.some(([, digits]) => digits.endsWith("0")) ? ["omit trailing decimal zeros"] : []),
        ];
      }
      case "negative-addends":
        return /^\(-\d+\)\s*\+\s*\(-\d+\)/.test(printed) ? [] : ["same-sign addition must use two negative addends"];
      case "fractional-result":
        return responses.some(value => valueOf(value)?.bottom === BigInt(1)) ? ["the result must have a fractional part"] : [];
      case "nontrivial-arithmetic": {
        const prompts = face.kind === "fields" ? face.rows.map(row => row.label) : [printed];
        return prompts.some(prompt => hasArithmeticShortcut(prompt.replaceAll("−", "-")))
          ? ["avoid unit factors, self-division and cancelling sums or differences"] : [];
      }
      case "nontrivial-division":
        return /÷\s*\(?[+-]?1\b(?![/.]|\s+\d+\s*\/)/.test(printed) ? ["divide by a non-unit value"] : [];
      case "nonzero-result":
        return answer.parts.some(part => part.value === "0") ? ["the result must be nonzero"] : [];
      case "positive-coefficient-result":
        return answer.parts.length === 1 && answer.parts[0].kind === "simplified-expression" &&
          /^(?:[1-9]\d*)?[a-z]$/.test(responses[0]) ? [] : ["the simplified term must have a positive coefficient"];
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
