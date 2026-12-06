import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const bounds = { min: 2, max: 18 };
const key: Answer = { parts: [{ name: "answer", kind: "simplified-expression", value: "3x^2-2x+1" }] };
function fact(divisor: number) {
  const cubic = 3 * divisor;
  const square = 2 * divisor;
  const prompt = `(${cubic} x^3 − ${square} x^2 + ${divisor} x) ÷ ${divisor} x`;
  return {
    prompt,
    answer: key,
    features: { n: divisor / 2 },
    widths: { characters: prompt.length },
    steps: [
      `${cubic}x^3 ÷ (${divisor}x) = 3x^2`,
      `-${square}x^2 ÷ (${divisor}x) = -2x`,
      `${divisor}x ÷ (${divisor}x) = 1`,
      key.parts[0].value,
    ].map(said),
  };
}

const space = new Map(Array.from({ length: 17 }, (_, i) => {
  const printed = fact(4 + i * 2);
  return [printed.prompt, printed];
}));
const rowsFor = (divisor: number) => line(fact(divisor).prompt);
const synthetic = fact(14);

export const polynomialDivisionFacts: ShapeRegistration = {
  id: "poly.divide",
  working: "polynomial-quotients",
  limits: { n: rangeLimit(2, 18) },
  read: rows => space.get(expressionIn(rows) ?? "") ?? null,
  space: [...space.keys()].map(line),
  cases: [{ name: "divide three terms by the same monomial", limits: { n: bounds } }],
  smallSpaces: [{ name: "two divisors", limits: { n: { min: 6, max: 7 } }, questions: [rowsFor(12), rowsFor(14)] }],
  witnesses: [{ limit: "n", limits: { n: { min: 5, max: 8 } }, inside: rowsFor(14), outside: rowsFor(18) }],
  harder: [{ name: "larger printed coefficients", easier: rowsFor(14), harder: rowsFor(36) }],
  examples: [{ name: "divide each term before collecting", rows: line(synthetic.prompt), answer: key, steps: synthetic.steps }],
  refusedLimits: [{ name: "outside the scale range", raw: { n: { min: 2, max: 19 } }, problem: "n must be from 2 to 18" }],
  refusedRows: [
    { name: "different constant term", rows: line("(42 x^3 − 28 x^2 + 28 x) ÷ 14 x") },
    { name: "odd divisor", rows: rowsFor(15) },
    { name: "zero divisor", rows: line("(42 x^3 − 28 x^2 + 14 x) ÷ 0 x") },
    { name: "outside the scale range", rows: rowsFor(38) },
  ],
};
