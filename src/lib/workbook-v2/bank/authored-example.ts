import { affineExpression } from "../shapes/affine-expression";
import { collectExpression } from "../shapes/collect-expression";
import { lcm } from "../shapes/fraction";
import { isSame, valueOf } from "../shapes/fraction-read";
import type { FieldReader } from "./fields";

export interface AuthoredExample {
  equation: string;
  explanation: string;
  story?: string;
  at?: Record<string, number>;
  compactPadding?: "roomy";
  numberLine?: true;
}

export function numberLineMoves(equation: string) {
  const moves = equation.replaceAll("−", "-").split(", ").map(chain =>
    /^(-?\d+) ([+-]) ([1-9]\d?) = (-?\d+)$/.exec(chain));
  if (moves.length !== 2 || moves[0]?.[2] !== "+" || moves[1]?.[2] !== "-") return null;
  const parsed = moves.map(match => ({ start: Number(match![1]), end: Number(match![4]) }));
  const points = [0, ...parsed.flatMap(({ start, end }) => [start, end])];
  return Math.max(...points) - Math.min(...points) <= 20 ? parsed : null;
}

function trueChain(chain: string, at: Readonly<Record<string, number>>): boolean {
  const terms = chain.split(" = ");
  if (terms.length < 2 || terms.length > 6) return false;

  if (Object.keys(at).length === 0 && terms.some(term => /[a-z]/.test(term))) {
    const [first, ...rest] = terms.map(term => {
      const affine = affineExpression(term);
      if (affine) return [affine.coefficient, affine.constant].map(({ top, bottom }) => `${top}/${bottom}`).join(",");
      return collectExpression(term);
    });
    if (first !== null && rest.every(term => term === first)) return true;
    const [collected, ...others] = terms.map(collectExpression);
    return collected !== null && others.every(term => term === collected);
  }

  const [first, ...rest] = terms.map(term => {
    const substituted = term.replace(/[abx]/g, letter => Object.hasOwn(at, letter) ? `(${at[letter]})` : letter);
    const arithmetic = substituted.replace(/(\d)\(/g, "$1 × (").replace(/(^|\()\+/g, "$1");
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
  const fields = r.object(place, raw, ["equation", "explanation"], ["at", "story", "compactPadding", "numberLine"]);
  if (!fields) return null;
  const equation = r.text(place, fields, "equation", 70);
  const explanation = r.text(place, fields, "explanation", 125);
  const story = Object.hasOwn(fields, "story") ? r.text(place, fields, "story", 190) : undefined;
  if (!equation || !explanation || story === null) return null;
  const compactPadding = fields.compactPadding === "roomy" ? "roomy" : undefined;
  if (Object.hasOwn(fields, "compactPadding") && (!compactPadding || story)) {
    r.problem(place, 'compactPadding must be "roomy" on a written calculation');
    return null;
  }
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
  if (Object.hasOwn(fields, "numberLine") && (fields.numberLine !== true || story || !numberLineMoves(equation))) {
    r.problem(place, "a number line needs a rightward addition and a leftward subtraction within 20 places");
    return null;
  }
  return { equation, explanation, ...(compactPadding && { compactPadding }), ...(story && { story }),
    ...(fields.numberLine === true && { numberLine: true }), ...(Object.hasOwn(fields, "at") && { at }) };
}
