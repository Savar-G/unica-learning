import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max: number) => ({ min, max });
const limits = (a: number, b: number, x: number, y: number) => ({
  coefficient: range(a, b), input: range(x, y),
});
const bounds = limits(1, 9, 1, 9);
const print = (a: number, x: number) => `lim(x→${x}) x^2 + ${a === 1 ? "" : a + " "}x`;
const fixtures = Array.from({ length: 9 }, (_, i) => Array.from({ length: 9 }, (_, j) => {
  const a = i + 1, x = j + 1;
  return { a, x, value: String(x ** 2 + a * x) };
})).flat();
const known = new Map(fixtures.map(f => [print(f.a, f.x), f]));
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value }] });

export const polynomialLimitRegistration: ShapeRegistration = {
  id: "limit.polynomial-substitution",
  working: "fractions",
  limits: { coefficient: rangeLimit(1, 9), input: rangeLimit(1, 9) },
  read(rows) {
    const fixture = known.get(expressionIn(rows) ?? "");
    if (!fixture) return null;
    const { a, x, value } = fixture;
    return {
      answer: key(value), widths: { characters: value.length }, features: { coefficient: a, input: x },
      steps: [`${x} × ${x} + ${a} × ${x} = ${value}`, value].map(said),
    };
  },
  space: fixtures.map(f => line(print(f.a, f.x))),
  cases: [{ name: "substitute into a polynomial limit", limits: bounds }],
  smallSpaces: [{ name: "the same polynomial at two inputs", limits: limits(2, 2, 3, 4), questions: [line(print(2, 3)), line(print(2, 4))] }],
  witnesses: [
    { limit: "coefficient", limits: limits(1, 1, 1, 9), inside: line(print(1, 2)), outside: line(print(2, 2)) },
    { limit: "input", limits: limits(1, 9, 2, 2), inside: line(print(3, 2)), outside: line(print(3, 3)) },
  ],
  harder: [{ name: "a greater input", easier: line(print(3, 2)), harder: line(print(3, 4)) }],
  examples: [{
    name: "direct substitution",
    rows: line("lim(x→3) x^2 + 4 x"),
    answer: key("21"),
    steps: ["3 × 3 + 4 × 3 = 21", "21"].map(said),
  }],
  refusedLimits: [{ name: "input outside the practice range", raw: limits(1, 9, 0, 2), problem: "input must be from 1 to 9" }],
  refusedRows: [
    { name: "wrong variable", rows: line("lim(y→2) x^2 + 3 x") },
    { name: "a quotient requires a different method", rows: line("lim(x→2) (x^2+3x)/(x-2)") },
    { name: "unsupported constant term", rows: line("lim(x→2) x^2 + 3 x + 1") },
  ],
};
