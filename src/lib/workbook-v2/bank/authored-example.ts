import type { FlowToken } from "../contract";
import { lcm } from "../shapes/fraction";
import { evaluateExpression } from "../shapes/rational-expression";
import type { FieldReader } from "./fields";

export interface AuthoredExample {
  equation: string;
  explanation: string;
  placeName?: { decimal: string; name: string };
  bottomClearance?: true;
  trueMinus?: true;
  tightBrackets?: true;
  mathItalicX?: true;
  storyPrompt?: readonly FlowToken[];
  bracketDivision?: { dividend: string; divisor: string; result: string; lines: readonly string[] };
  barModel?: { parts: readonly string[]; total: string };
}

export interface WorkedStory extends AuthoredExample { story: string; result: string }
export const isWorkedStory = (example: AuthoredExample): example is WorkedStory => "story" in example && "result" in example;

export function authoredFractionRewrites(equation: string) {
  const terms = equation.split(" · ");
  if (terms.length < 2 || terms.length > 3) return null;
  const rewrites = terms.map(term => /^([1-9]\d{0,3})\/([1-9]\d{0,3}) = ([1-9]\d{0,3})\/([1-9]\d{0,3})$/.exec(term));
  if (!rewrites.every(match => match !== null)) return null;
  const target = Number(rewrites[0][4]);
  const sources = rewrites.map(([, top, bottom]) => `${top}/${bottom}`);
  if (new Set(sources).size !== sources.length || rewrites.some(([, top, bottom, renamed, denominator]) =>
    Number(denominator) !== target || Number(top) >= Number(bottom) || Number(renamed) >= target ||
    Number(top) * target !== Number(renamed) * Number(bottom))) return null;
  const common = rewrites.map(match => Number(match[2])).reduce(lcm, 1);
  return common === target ? { sources, target } : null;
}

function trueEquation(equation: string): boolean {
  if (equation.includes(" · ")) return authoredFractionRewrites(equation) !== null;
  const common = /^LCM\(([1-9]\d{0,2}(?:, ?[1-9]\d{0,2}){1,2})\) = ([1-9]\d{0,5})$/.exec(equation);
  if (common) return common[1].split(",").map(Number).reduce(lcm) === Number(common[2]);

  const substitution = /^x = ([0-9 /]+)\. ([^=]+) = (.*)$/.exec(equation);
  const written = substitution ? `${substitution[2].replace(/\bx\b/g, `(${substitution[1]})`)} = ${substitution[3]}` : equation;
  const terms = written.replaceAll("−", "-").split(" = ");
  if (terms.length < 2 || terms.length > 6) return false;
  const [first, ...rest] = terms.map((term, index) => evaluateExpression(index === 0 || index === terms.length - 1 ? term
    : term.replace(/\b(\d+) (\d+)\/(\d+)\b/g, (written, whole, top, bottom) =>
      Number(top) >= Number(bottom) ? `(${whole} + ${top}/${bottom})` : written)));
  return first !== null && rest.every(term => term?.top === first.top && term.bottom === first.bottom);
}

export function readAuthoredExample(r: FieldReader, location: string, raw: unknown): AuthoredExample | null {
  const place = `${location}, authored example`;
  const fields = r.object(place, raw, ["equation", "explanation"]);
  if (!fields) return null;
  const equation = r.text(place, fields, "equation", 70);
  const explanation = r.text(place, fields, "explanation", 125);
  if (!equation || !explanation) return null;
  if (!trueEquation(equation)) {
    r.problem(place, "the written equalities must evaluate to the same value");
    return null;
  }
  return { equation, explanation };
}
