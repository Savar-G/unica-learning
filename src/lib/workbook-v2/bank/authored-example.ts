import { affineExpression } from "../shapes/affine-expression";
import { collectExpression } from "../shapes/collect-expression";
import { lcm } from "../shapes/fraction";
import { isSame, simplestOf, valueOf } from "../shapes/fraction-read";
import { exactLinearEquation } from "../shapes/exact-linear-equation";
import type { FieldReader } from "./fields";

export interface AuthoredExample {
  equation: string;
  explanation: string;
  story?: string;
  at?: Record<string, number>;
  compactPadding?: "roomy";
  mathStyle?: "standard";
  numberLine?: true;
  separateEquations?: true;
  solving?: { steps: string[]; check?: true };
}

function equationRoot(equation: string): string | undefined {
  return exactLinearEquation.solveAgain([`${equation}, x=□`])?.answer.parts[0].value;
}

export function writtenSubstitution(equation: string, root: string): string {
  const [left, right] = equation.split(" = ");
  const written = (side: string) => side.replaceAll("x", `(${root})`);
  const fn = affineExpression(left);
  const value = fn && valueOf(`(${fn.coefficient.top}/${fn.coefficient.bottom}) × (${root}) + (${fn.constant.top}/${fn.constant.bottom})`, true);
  const sign = value && value.top < BigInt(0) ? "-" : "";
  const magnitude = value && simplestOf({ ...value, top: value.top < BigInt(0) ? -value.top : value.top });
  const checked = magnitude !== null && magnitude !== undefined ? sign + magnitude : right;
  return `Check: ${written(left)} = ${written(right)}${written(right) === checked ? "" : ` = ${checked}`}`;
}

function readSolving(r: FieldReader, place: string, raw: unknown, equation: string): AuthoredExample["solving"] | null {
  const fields = r.object(place, raw, ["steps"], ["check"]);
  if (!fields) return null;
  const steps = r.list(place, fields, "steps");
  const root = equationRoot(equation);
  if (!root || steps.length < 1 || steps.length > 4 ||
      !steps.every((step): step is string => typeof step === "string" && step.length <= 64) ||
      steps.at(-1) !== `x = ${root}` ||
      new Set([equation, ...steps]).size !== steps.length + 1 ||
      steps.slice(0, -1).some(step => equationRoot(step) !== root)) {
    r.problem(place, "the solving steps must preserve the equation's unique solution and end with the exact value of x");
    return null;
  }
  if (Object.hasOwn(fields, "check") && fields.check !== true) {
    r.problem(place, "the check must be true");
    return null;
  }
  return { steps, ...(fields.check === true && { check: true }) };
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
  const fields = r.object(place, raw, ["equation", "explanation"], ["at", "story", "compactPadding", "numberLine", "solving", "separateEquations", "mathStyle"]);
  if (!fields) return null;
  const equation = r.text(place, fields, "equation", 70);
  const explanation = r.text(place, fields, "explanation", 125);
  const story = Object.hasOwn(fields, "story") ? r.text(place, fields, "story", 190) : undefined;
  if (!equation || !explanation || story === null) return null;
  const mathStyle = fields.mathStyle === "standard" ? "standard" : undefined;
  if (Object.hasOwn(fields, "mathStyle") && !mathStyle) {
    r.problem(place, 'mathStyle must be "standard"');
    return null;
  }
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
  const solving = Object.hasOwn(fields, "solving") ? readSolving(r, place, fields.solving, equation) : undefined;
  if (solving === null) return null;
  if (solving && (story || fields.numberLine || Object.hasOwn(fields, "at"))) {
    r.problem(place, "a solving example supplies its own equation steps and exact solution");
    return null;
  }
  if (!solving && !trueEquation(equation, at)) {
    r.problem(place, "the written equalities must evaluate to the same value");
    return null;
  }
  if (Object.hasOwn(fields, "numberLine") && (fields.numberLine !== true || story || !numberLineMoves(equation))) {
    r.problem(place, "a number line needs a rightward addition and a leftward subtraction within 20 places");
    return null;
  }
  if (Object.hasOwn(fields, "separateEquations") &&
      (fields.separateEquations !== true || story || solving || fields.numberLine ||
        equation.includes("/") || equation.split(", ").length !== 2)) {
    r.problem(place, "separate equations require two short written calculations");
    return null;
  }
  return { equation, explanation, ...(mathStyle && { mathStyle }), ...(fields.separateEquations === true && { separateEquations: true }), ...(solving && { solving }), ...(compactPadding && { compactPadding }), ...(story && { story }),
    ...(fields.numberLine === true && { numberLine: true }), ...(Object.hasOwn(fields, "at") && { at }) };
}
