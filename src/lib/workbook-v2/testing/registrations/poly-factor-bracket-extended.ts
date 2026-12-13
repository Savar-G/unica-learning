import fc from "fast-check";
import { WORKED_POLYNOMIALS } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const examples = [
  ["powers of x and y", "2x^2y(x+2)+3xy(x+2)", "2 x^2 y (x + 2) + 3 x y (x + 2)", "xy(x+2)(2x+3)", "xy(x+2)(2x+3)"],
  ["remaining difference of squares", "2x^2(x+3)-8(x+3)", "2 x^2 (x + 3) − 8 (x + 3)", "2(x+3)(x^2-4)", "2(x+3)(x-2)(x+2)"],
  ["a remaining term in y", "3xy^2(x+4)+5xy(x+4)", "3 x y^2 (x + 4) + 5 x y (x + 4)", "xy(x+4)(3y+5)", "xy(x+4)(3y+5)"],
  ["common integer and powers", "4x^2y(x+2)+6xy(x+2)", "4 x^2 y (x + 2) + 6 x y (x + 2)", "2xy(x+2)(2x+3)", "2xy(x+2)(2x+3)"],
  ["plain square difference", "x^2(x+4)-9(x+4)", "x^2 (x + 4) − 9 (x + 4)", "(x+4)(x^2-9)", "(x+4)(x-3)(x+3)"],
  ["higher common power", "2x^3y(x+2)+3x^2y(x+2)", "2 x^3 y (x + 2) + 3 x^2 y (x + 2)", "x^2y(x+2)(2x+3)", "x^2y(x+2)(2x+3)"],
  ["a different common bracket", "3x^2y(x+5)+4xy(x+5)", "3 x^2 y (x + 5) + 4 x y (x + 5)", "xy(x+5)(3x+4)", "xy(x+5)(3x+4)"],
].map(([name, expression, ink, intermediate, value]) => ({
  name, rows: [ink + "=□"], answer: { parts: [{ name: "answer", kind: "simplified-expression" as const, value }] },
  steps: [`${expression} = ${intermediate}`, ...(intermediate === value ? [] : [`${intermediate} = ${value}`]), value].map(said), features: { expressions: expression },
  widths: { characters: value.length },
}));
const expressions = examples.map(example => example.features.expressions);
const has = (value: unknown, list: unknown) => Array.isArray(list) && list.includes(value);
const bad = "2x^2(x+3)-6(x+3)";

export const factorBracketExtendedFacts: ShapeRegistration = {
  id: "poly.factor-bracket-extended",
  working: "extended-common-bracket",
  templates: new Map([[WORKED_POLYNOMIALS, TEMPLATES.get(WORKED_POLYNOMIALS)!]]),
  limits: { expressions: {
    values: fc.subarray(expressions, { minLength: 1 }), allows: has,
    widen: (a, b) => expressions.filter(expression => has(expression, a) || has(expression, b)),
    bad: [undefined, [], [bad], [expressions[0], expressions[0]]],
  } },
  read: rows => examples.find(example => rows.length === 1 && rows[0] === example.rows[0]) ?? null,
  space: examples.map(example => example.rows),
  cases: [{ name: "common powers and a second factorization", limits: { expressions } }],
  smallSpaces: [{ name: "two shared powers", limits: { expressions: [expressions[0], expressions[2]] }, questions: [examples[0].rows, examples[2].rows] }],
  witnesses: [{ limit: "expressions", limits: { expressions: expressions.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "the remaining bracket still splits", easier: examples[0].rows, harder: examples[1].rows }],
  examples,
  refusedLimits: [{ name: "irreducible difference", raw: { expressions: [bad] }, problem: "expressions: use distinct common-bracket sums with two common powers or a factorable square difference" }],
  refusedRows: [{ name: "unmatched bracket", rows: [examples[0].rows[0].replace(/2\)=□$/, "3)=□")] }],
};
