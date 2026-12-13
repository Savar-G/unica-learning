import type { FlowToken } from "../contract";
import { affineExpression } from "../shapes/affine-expression";
import { lcm } from "../shapes/fraction";
import { isSame, valueOf } from "../shapes/fraction-read";
import type { FieldReader } from "./fields";

export interface AuthoredExample {
  equation: string;
  explanation: string;
  at?: Record<string, number>;
  /** The prompt of a generated worked story. Frozen authored equations keep the original fields. */
  storyPrompt?: readonly FlowToken[];
}

function trueChain(chain: string, at: Readonly<Record<string, number>>): boolean {
  const terms = chain.split(" = ");
  if (terms.length < 2 || terms.length > 6) return false;

  // An unbound letter is an identity. Compare exact affine coefficients and constants.
  if (Object.keys(at).length === 0 && terms.some(term => term.includes("x"))) {
    const [first, ...rest] = terms.map(affineExpression);
    return first !== null && rest.every(term => term !== null &&
      term.coefficient.top === first.coefficient.top && term.coefficient.bottom === first.coefficient.bottom &&
      term.constant.top === first.constant.top && term.constant.bottom === first.constant.bottom);
  }

  const [first, ...rest] = terms.map(term => {
    const substituted = term.replace(/[abx]/g, letter => Object.hasOwn(at, letter) ? `(${at[letter]})` : letter);
    const arithmetic = substituted.replace(/(\d)\(/g, "$1 × (").replace(/^\+/, "");
    const affine = affineExpression(term);
    if (affine && Object.hasOwn(at, "x")) {
      const { coefficient, constant } = affine;
      return valueOf(`(${coefficient.top}/${coefficient.bottom}) × (${at.x}) + (${constant.top}/${constant.bottom})`, true);
    }
    return valueOf(arithmetic, true);
  });
  return first !== null && rest.every(term => term !== null && isSame(term, first));
}

function trueEquation(equation: string, at: Readonly<Record<string, number>>): boolean {
  const common = /^LCM\(([1-9]\d{0,2}(?:, [1-9]\d{0,2}){1,2})\) = ([1-9]\d{0,5})$/.exec(equation);
  if (common) return common[1].split(", ").map(Number).reduce(lcm) === Number(common[2]);
  return equation.replaceAll("−", "-").split(", ").every(chain => trueChain(chain, at));
}

export function readAuthoredExample(r: FieldReader, location: string, raw: unknown): AuthoredExample | null {
  const place = `${location}, authored example`;
  const fields = r.object(place, raw, ["equation", "explanation"], ["at"]);
  if (!fields) return null;
  const equation = r.text(place, fields, "equation", 70);
  const explanation = r.text(place, fields, "explanation", 125);
  if (!equation || !explanation) return null;
  const at: Record<string, number> = {};
  if (Object.hasOwn(fields, "at")) {
    const values = r.object(place, fields.at, [], ["a", "b", "x"]);
    if (!values) return null;
    if (Object.keys(values).length === 0) {
      r.problem(place, "example inputs must include at least one letter and value");
      return null;
    }
    for (const [letter, value] of Object.entries(values)) {
      if (typeof value !== "number" || !Number.isInteger(value) || Math.abs(value) > 99 || !equation.includes(letter)) {
        r.problem(place, "each example input must name a letter in the equation and give a whole value from -99 to 99");
        return null;
      }
      at[letter] = value;
    }
  }
  if (!trueEquation(equation, at)) {
    r.problem(place, "the written equalities must evaluate to the same value");
    return null;
  }
  return { equation, explanation, ...(Object.hasOwn(fields, "at") && { at }) };
}
