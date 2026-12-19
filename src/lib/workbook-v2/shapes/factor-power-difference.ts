import { greatestCommonDivisor as gcd, type Answer, type Notation } from "../contract";
import { validExpression } from "../polynomial-answer";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Linear = readonly [slope: number, constant: number];
type Quadratic = readonly [leading: number, middle: number, constant: number];
type Form = { root: number; scale?: number } & (
  { kind: "monomial"; letter: string } | { kind: "linear"; inside: Linear } | { kind: "quadratic"; constant: number }
);
interface Question { expression: string }
interface Limits { expressions: string[] }

function readForm(text: string): Form | null {
  const scaled = /^([49])([a-z])\^4-([1-9]\d{0,4})$/.exec(text);
  if (scaled) {
    const [, leading, letter, constant] = scaled;
    const scale = Number(leading);
    const root = Math.round((Number(constant) / scale) ** 0.25);
    return root >= 2 && scale * root ** 4 === Number(constant) ? { kind: "monomial", root, letter, scale } : null;
  }
  const power = /^(?:([a-z])|\(([2-9]?)x([+-][1-9])\))\^4-([1-9]\d{0,3})$/.exec(text);
  if (power) {
    const [, letter, lead, constant, magnitude] = power;
    const root = Math.round(Number(magnitude) ** 0.25);
    if (root < 2 || root ** 4 !== Number(magnitude)) return null;
    return letter ? { kind: "monomial", root, letter } :
      { kind: "linear", inside: [Number(lead || 1), Number(constant)], root };
  }
  const double = /^\(x\^2([+-][1-9]\d?)\)\^2-([1-9]\d{0,3})$/.exec(text);
  if (!double) return null;
  const constant = Number(double[1]), root = Math.sqrt(Number(double[2]));
  const lowerFactor = Math.sqrt(root - constant);
  return Number.isInteger(root) && Number.isInteger(lowerFactor) && lowerFactor >= 2 && root + constant > 0
    ? { kind: "quadratic", root, constant } : null;
}

function quadratics(form: Form): [Quadratic, Quadratic] {
  if (form.kind === "quadratic") {
    return [[1, 0, form.constant - form.root], [1, 0, form.constant + form.root]];
  }
  const [a, b] = form.kind === "linear" ? form.inside : [1, 0];
  return [[a * a, 2 * a * b, b * b - form.root ** 2], [a * a, 2 * a * b, b * b + form.root ** 2]];
}

const variableOf = (form: Form) => form.kind === "monomial" ? form.letter : "x";

function written(coefficients: readonly number[], variable: string): string {
  return coefficients.flatMap((coefficient, i) => {
    if (!coefficient) return [];
    const power = coefficients.length - i - 1;
    const letter = power === 0 ? "" : power === 1 ? variable : `${variable}^2`;
    const sign = coefficient < 0 ? "-" : i === 0 ? "" : "+";
    const magnitude = Math.abs(coefficient);
    return [sign + (letter && magnitude === 1 ? "" : magnitude) + letter];
  }).join("");
}

function product([a, b]: readonly [Linear, Linear], upper: Quadratic, variable: string): string {
  const commonA = gcd(...a), commonB = gcd(...b);
  const commonUpper = gcd(upper[0], gcd(upper[1], upper[2]));
  const outside = commonA * commonB * commonUpper;
  const linear = ([slope, constant]: Linear, common: number) => `(${written([slope / common, constant / common], variable)})`;
  const group = (constant: number, factor: Linear, common: number) => constant ? linear(factor, common) : "";
  const outsideVariable = a[1] === 0 || b[1] === 0 ? variable : "";
  return (outside === 1 ? "" : outside) + outsideVariable + group(a[1], a, commonA) + group(b[1], b, commonB) +
    `(${written(upper.map(value => value / commonUpper), variable)})`;
}

function authoredFactors(form: Form): [Linear, Linear] {
  if (form.kind === "quadratic") {
    const n = Math.sqrt(form.root - form.constant);
    return [[1, -n], [1, n]];
  }
  const [a, b] = form.kind === "linear" ? form.inside : [1, 0];
  return [[a, b - form.root], [a, b + form.root]];
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const scaleOf = (form: Form) => form.scale === undefined ? "" : String(form.scale);
const answer = ({ expression }: Question) => {
  const form = readForm(expression)!;
  return key(scaleOf(form) + product(authoredFactors(form), quadratics(form)[1], variableOf(form)));
};

function readAnswer(form: Form): Answer | null {
  const [[a, b, c], upper] = quadratics(form);
  const d = Math.sqrt(b * b - 4 * a * c);
  const factor = (n: number): Linear => {
    const divisor = gcd(2 * a, n);
    return [2 * a / divisor, -n / divisor];
  };
  if (!Number.isInteger(d) || d <= 0) return null;
  const [first, second] = [factor(-b + d), factor(-b - d)];
  const content = a / (first[0] * second[0]);
  if (!Number.isInteger(content) || (first[0] * second[1] + first[1] * second[0]) * content !== b ||
      first[1] * second[1] * content !== c) return null;
  return key(scaleOf(form) + product([[first[0] * content, first[1] * content], second], upper, variableOf(form)));
}

const number = (n: number): Notation => ({ kind: "num", text: String(n) });
const sign = (n: number): Notation => ({ kind: "sign", sign: n < 0 ? "−" : "+" });
const row = (items: Notation[]): Notation => ({ kind: "row", items });
const group = (items: Notation[]): Notation => ({ kind: "group", body: row(items) });
const power = (base: Notation, exponent: number): Notation => ({ kind: "power", base, exponent: number(exponent) });

function face({ expression }: Question) {
  const form = readForm(expression)!;
  const variable = { kind: "var" as const, name: variableOf(form) };
  let left: Notation;
  if (form.kind === "linear") {
    const [a, b] = form.inside;
    left = power(group([...(a === 1 ? [] : [number(a)]), variable, sign(b), number(Math.abs(b))]), 4);
  } else if (form.kind === "quadratic") {
    left = power(group([power(variable, 2), sign(form.constant), number(Math.abs(form.constant))]), 2);
  } else {
    left = power(variable, 4);
  }
  return expressionFace(row([...(form.scale === undefined ? [] : [number(form.scale)]),
    left, sign(-1), number((form.scale ?? 1) * form.root ** (form.kind === "quadratic" ? 2 : 4))]));
}

export const factorPowerDifference: Shape<Limits, Question> = {
  id: "poly.factor-power-difference",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const unknown = Object.keys(raw).find(field => field !== "expressions");
    if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    if (!Array.isArray(raw.expressions) ||
        raw.expressions.length < 1 || raw.expressions.length > 100) {
      return { ok: false, problem: "expressions must list 1 to 100 differences of powers" };
    }
    const expressions = new Set<string>();
    for (const expression of raw.expressions) {
      if (typeof expression !== "string" || !readForm(expression) || expressions.has(expression) ||
          !validExpression(answer({ expression }).parts[0].value)) {
        return { ok: false, problem: "expressions: use distinct differences whose first factor splits into two linear factors" };
      }
      expressions.add(expression);
    }
    return { ok: true, limits: { expressions: [...expressions] } };
  },
  ...smallSpace<Limits, Question>({
    list: ({ expressions }) => expressions.map(expression => ({ expression })),
    item: question => ({ question, answer: answer(question) }),
    width: question => answer(question).parts[0].value.length,
    difficulty: ({ expression }) => {
      const form = readForm(expression)!;
      return 100 * Number(form.kind !== "monomial") + 50 * Number(form.scale !== undefined) + expression.length;
    },
  }),
  answer,
  face,
  steps(question) {
    const form = readForm(question.expression)!;
    const [lower, upper] = quadratics(form);
    const variable = variableOf(form);
    const middle = `${scaleOf(form)}(${written(lower, variable)})(${written(upper, variable)})`;
    const value = answer(question).parts[0].value;
    return [`${question.expression} = ${middle}`, `${middle} = ${value}`, value].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const ink = expressionOf(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const expression = ink.replace(/[−–]/g, "-").replace(/\s+/g, "");
    const form = readForm(expression);
    const answerFromPrint = form && readAnswer(form);
    return answerFromPrint ? { question: { expression }, answer: answerFromPrint } : null;
  },
};
