import fc from "fast-check";
import { WORKED_POLYNOMIALS } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const examples = [
  ["plain fourth power", "x^4-16", "x^4 − 16", "(x^2-4)(x^2+4)", "(x-2)(x+2)(x^2+4)"],
  ["linear bracket to a fourth power", "(x+1)^4-81", "(x + 1)^4 − 81", "(x^2+2x-8)(x^2+2x+10)", "(x-2)(x+4)(x^2+2x+10)"],
  ["extract content and a monomial", "(2x+2)^4-16", "(2 x + 2)^4 − 16", "(4x^2+8x)(4x^2+8x+8)", "16x(x+2)(x^2+2x+2)"],
  ["split the difference inside a quadratic bracket", "(x^2+4)^2-169", "(x^2 + 4)^2 − 169", "(x^2-9)(x^2+17)", "(x-3)(x+3)(x^2+17)"],
  ["a negative shift", "(x-1)^4-81", "(x − 1)^4 − 81", "(x^2-2x-8)(x^2-2x+10)", "(x-4)(x+2)(x^2-2x+10)"],
  ["negative shift with common content", "(2x-2)^4-16", "(2 x − 2)^4 − 16", "(4x^2-8x)(4x^2-8x+8)", "16x(x-2)(x^2-2x+2)"],
  ["a different variable", "m^4-625", "m^4 − 625", "(m^2-25)(m^2+25)", "(m-5)(m+5)(m^2+25)"],
].map(([name, expression, ink, intermediate, value]) => ({
  name, rows: [ink + "=□"],
  answer: { parts: [{ name: "answer", kind: "simplified-expression" as const, value }] },
  steps: [said(`${expression} = ${intermediate}`), said(`${intermediate} = ${value}`), said(value)],
  features: { expressions: expression }, widths: { characters: value.length },
}));
const expressions = examples.map(example => example.features.expressions);
const contains = (value: unknown, list: unknown) => Array.isArray(list) && list.includes(value);

export const factorPowerDifferenceFacts: ShapeRegistration = {
  id: "poly.factor-power-difference",
  working: "polynomial-identities",
  templates: new Map([[WORKED_POLYNOMIALS, TEMPLATES.get(WORKED_POLYNOMIALS)!]]),
  limits: { expressions: {
    values: fc.subarray(expressions, { minLength: 1 }), allows: contains,
    widen: (a, b) => expressions.filter(expression => contains(expression, a) || contains(expression, b)),
    bad: [undefined, [], ["x^4-8"], ["(x^2+1)^2-16"], [expressions[0], expressions[0]]],
  } },
  read: rows => examples.find(example => rows.length === 1 && rows[0].replaceAll("−", "-") === example.rows[0].replaceAll("−", "-")) ?? null,
  space: examples.map(({ rows }) => rows),
  cases: [{ name: "fully factored power differences", limits: { expressions } }],
  smallSpaces: [{ name: "plain powers", limits: { expressions: [expressions[0], expressions[6]] }, questions: [examples[0].rows, examples[6].rows] }],
  witnesses: [{ limit: "expressions", limits: { expressions: expressions.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "extra content after splitting", easier: examples[0].rows, harder: examples[2].rows }],
  examples,
  refusedLimits: [{ name: "does not split twice", raw: { expressions: ["(x^2+1)^2-16"] }, problem: "expressions: use distinct differences whose first factor splits into two linear factors" }],
  refusedRows: [{ name: "wrong final sign", rows: ["x^4 + 16=□"] }],
};
