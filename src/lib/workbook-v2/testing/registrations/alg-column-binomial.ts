import fc from "fast-check";
import { ALGEBRA_BRACKETS_TEMPLATE } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const examples = [
  ["add like terms", "(2x+3)+(4x+5)", ["(2x+3)", "+(4x+5)"], ["2 + (4) = 6", "3 + (5) = 8"], "6x+8"],
  ["subtract both terms", "(7x-3)-(3x+2)", ["(7x-3)", "-(3x+2)"], ["7 - (3) = 4", "-3 - (2) = -5"], "4x-5"],
  ["subtract a negative", "(3x+12)-(-x-11)", ["(3x+12)", "-(-x-11)"], ["3 - (-1) = 4", "12 - (-11) = 23"], "4x+23"],
  ["add with a negative constant", "(2x-3)+(4x+5)", ["(2x-3)", "+(4x+5)"], ["2 + (4) = 6", "-3 + (5) = 2"], "6x+2"],
  ["add two negative constants", "(5x-5)+(2x-3)", ["(5x-5)", "+(2x-3)"], ["5 + (2) = 7", "-5 + (-3) = -8"], "7x-8"],
  ["add two implicit coefficients", "(x+4)+(x+3)", ["(x+4)", "+(x+3)"], ["1 + (1) = 2", "4 + (3) = 7"], "2x+7"],
  ["cancel the constants", "(5x+8)-(2x+8)", ["(5x+8)", "-(2x+8)"], ["5 - (2) = 3", "8 - (8) = 0"], "3x"],
  ["subtract matching terms", "(5x+3)-(5x+3)", ["(5x+3)", "-(5x+3)"], ["5 - (5) = 0", "3 - (3) = 0"], "0"],
] as const;
const cases = examples.map(([name, expression, rows, lines, value]) => ({
  name, rows, answer: { parts: [{ name: "answer", kind: "simplified-expression" as const, value }] },
  steps: [...lines, value].map(said), features: { expressions: expression }, widths: { characters: expression.length },
}));
const expressions = examples.map(([, expression]) => expression);
function read(rows: readonly string[]) {
  const known = cases.find(example => example.rows.length === rows.length && example.rows.every((row, i) => row === rows[i]));
  if (known || rows.length !== 2) return known ?? null;
  // The same arithmetic remains valid when a printed sign changes.
  const first = /^\((-?(?:1[0-2]|[2-9])?)x([+-](?:1[0-2]|[1-9]))\)$/.exec(rows[0]);
  const second = /^([+-])\((-?(?:1[0-2]|[2-9])?)x([+-](?:1[0-2]|[1-9]))\)$/.exec(rows[1]);
  if (!first || !second || first[2].length !== second[3].length) return null;
  const slope = (coefficient: string) => coefficient === "-" ? -1 : +(coefficient || 1);
  const polarity = second[1] === "+" ? 1 : -1;
  const a = slope(first[1]), b = +first[2], c = slope(second[2]), d = +second[3];
  const x = a + polarity * c, n = b + polarity * d;
  const term = x === 0 ? "" : x === 1 ? "x" : x === -1 ? "-x" : `${x}x`;
  const value = !term ? String(n) : term + (n > 0 ? `+${n}` : n < 0 ? String(n) : "");
  const expression = rows.join("");
  return {
    answer: { parts: [{ name: "answer", kind: "simplified-expression" as const, value }] },
    steps: [`${a} ${second[1]} (${c}) = ${x}`, `${b} ${second[1]} (${d}) = ${n}`, value].map(said),
    features: { expressions: expression }, widths: { characters: expression.length },
  };
}
const includes = (value: unknown, list: unknown) => Array.isArray(list) && list.includes(value);
export const columnBinomialFacts: ShapeRegistration = {
  id: "alg.column-binomial",
  working: "algebra-columns",
  templates: new Map([[ALGEBRA_BRACKETS_TEMPLATE, TEMPLATES.get(ALGEBRA_BRACKETS_TEMPLATE)!]]),
  limits: { expressions: {
    values: fc.subarray(expressions, { minLength: 1 }), allows: includes,
    widen: (one, other) => expressions.filter(value => includes(value, one) || includes(value, other)),
    bad: [undefined, [], ["(2x+10)+(4x+5)"], [expressions[0], expressions[0]]],
  } },
  read,
  space: cases.map(example => example.rows),
  cases: [{ name: "add and subtract binomials", limits: { expressions } }],
  smallSpaces: [{ name: "addition and subtraction", limits: { expressions: expressions.slice(0, 2) }, questions: cases.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "expressions", limits: { expressions: [expressions[0]] }, inside: cases[0].rows, outside: cases[1].rows }],
  harder: [{ name: "subtracting a binomial", easier: cases[0].rows, harder: cases[1].rows }],
  examples: cases,
  refusedLimits: [{ name: "different constant widths", raw: { expressions: ["(2x+10)+(4x+5)"] },
    problem: "expressions: use distinct binomial pairs with aligned variable and constant places" }],
  refusedRows: [{ name: "missing subtraction sign", rows: ["(7x-3)", "(3x+2)"] }],
};
