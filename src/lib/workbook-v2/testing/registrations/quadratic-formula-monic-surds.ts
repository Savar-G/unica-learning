import { greatestCommonDivisor, type Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const bounds = { min: 1, max: 10 };
const full = { linear: bounds, constant: bounds };

function fact(linear: number, constant: number) {
  const squared = 4 * (constant + (linear / 2) ** 2);
  let factor = Math.floor(Math.sqrt(squared));
  while (squared % (factor * factor) !== 0) factor--;
  const radicand = squared / (factor * factor);
  if (radicand === 1) return null;

  const common = greatestCommonDivisor(greatestCommonDivisor(2, linear), factor);
  const scale = factor / common;
  const pair = `${linear / common}±${scale === 1 ? "" : scale}√${radicand}`;
  const value = common === 2 ? pair : `(${pair})/2`;

  const text = `x^2-${linear === 1 ? "" : linear}x-${constant}=0, x`;
  const answer: Answer = { parts: [{ name: "answer", kind: "quadratic-solutions", value }] };
  return {
    text, answer,
    steps: [
      `(-${linear}) × (-${linear}) - 4 × 1 × (-${constant}) = ${squared}`,
      `x = (${linear}+/-sqrt(${squared}))/2`,
      value,
    ].map(said),
    features: { linear, constant },
    widths: { characters: Math.max(text.length, value.length) },
  };
}
const data = Array.from({ length: 10 }, (_, b) => Array.from({ length: 10 }, (_, c) => fact(b + 1, c + 1)))
  .flat().filter(entry => entry !== null);
const example = data.find(entry => entry.features.linear === 5 && entry.features.constant === 2)!;
const exact = (linear: number, constant: number) => ({
  linear: { min: linear, max: linear },
  constant: { min: constant, max: constant },
});

export const monicSurdFormulaFacts: ShapeRegistration = {
  id: "quadratic.formula-monic-surds",
  working: "quadratic-surd-formula",
  limits: { linear: rangeLimit(1, 10), constant: rangeLimit(1, 10) },
  space: data.map(entry => line(entry.text)),
  read: rows => data.find(entry => entry.text === expressionIn(rows)) ?? null,
  cases: [{ name: "monic equations with two irrational roots", limits: full }],
  smallSpaces: [{ name: "one nonsquare discriminant", limits: exact(5, 2), questions: [line(example.text)] }],
  examples: [{ name: "substitute into the quadratic formula", rows: line(example.text), answer: example.answer, steps: example.steps }],
  harder: [{ name: "larger discriminant", easier: line(example.text), harder: line("x^2-6x-2=0, x") }],
  witnesses: [
    { limit: "linear", limits: exact(5, 2), inside: line(example.text), outside: line("x^2-6x-2=0, x") },
    { limit: "constant", limits: exact(5, 2), inside: line(example.text), outside: line("x^2-5x-3=0, x") },
  ],
  refusedLimits: [{ name: "rational roots", raw: exact(1, 2), problem: "no question meets these limits" }],
  refusedRows: [
    { name: "square discriminant", rows: line("x^2-x-2=0, x") },
    { name: "nonmonic", rows: line("2x^2-5x-3=0, x") },
  ],
};
