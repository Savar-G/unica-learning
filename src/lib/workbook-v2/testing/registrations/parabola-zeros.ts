import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const range = { min: 1, max: 16 };
const full = { linear: range, constant: range };

function fact(linear: number, constant: number) {
  const square = 4 * (constant + (linear / 2) ** 2);
  let scale = Math.floor(Math.sqrt(square));
  while (square % (scale * scale) !== 0) scale--;
  const radical = square / (scale * scale);
  if (radical === 1) return null;

  const divisor = linear % 2 === 0 && scale % 2 === 0 ? 2 : 1;
  const coefficient = scale / divisor;
  const conjugates = `${linear / divisor}±${coefficient === 1 ? "" : coefficient}√${radical}`;
  const value = divisor === 2 ? conjugates : `(${conjugates})/2`;
  const polynomial = `x^2-${linear === 1 ? "" : linear}x-${constant}`;
  const text = `Zeros of y=${polynomial}`;
  const answer: Answer = { parts: [{ name: "answer", kind: "quadratic-solutions", value }] };
  return {
    text,
    answer,
    steps: [
      `${polynomial} = 0`,
      `(-${linear}) × (-${linear}) - 4 × 1 × (-${constant}) = ${square}`,
      `x = (${linear}+/-sqrt(${square}))/2`,
      value,
    ].map(said),
    features: { linear, constant },
    widths: { characters: Math.max(text.length, value.length) },
  };
}

const data = Array.from({ length: 16 }, (_, b) => Array.from({ length: 16 }, (_, c) => fact(b + 1, c + 1)))
  .flat().filter(entry => entry !== null);
const modelText = "Zeros of y=x^2-13x-4";
const example = data.find(entry => entry.text === modelText)!;
const exact = (linear: number, constant: number) => ({
  linear: { min: linear, max: linear },
  constant: { min: constant, max: constant },
});

export const parabolaZerosFacts: ShapeRegistration = {
  id: "parabola.zeros",
  working: "quadratic-surd-formula",
  limits: { linear: rangeLimit(1, 16), constant: rangeLimit(1, 16) },
  space: data.map(entry => line(entry.text)),
  read: rows => data.find(entry => entry.text === expressionIn(rows)) ?? null,
  cases: [{ name: "monic functions with two irrational zeros", limits: full }],
  smallSpaces: [{ name: "one nonsquare discriminant", limits: exact(13, 4), questions: [line(modelText)] }],
  examples: [{ name: "set the function to zero before using the quadratic formula", rows: line(modelText), answer: example.answer, steps: example.steps }],
  harder: [{ name: "larger discriminant", easier: line(modelText), harder: line("Zeros of y=x^2-14x-4") }],
  witnesses: [
    { limit: "linear", limits: exact(13, 4), inside: line(modelText), outside: line("Zeros of y=x^2-14x-4") },
    { limit: "constant", limits: exact(13, 4), inside: line(modelText), outside: line("Zeros of y=x^2-13x-5") },
  ],
  refusedLimits: [{ name: "rational roots", raw: exact(1, 6), problem: "no question meets these limits" }],
  refusedRows: [
    { name: "square discriminant", rows: line("Zeros of y=x^2-x-6") },
    { name: "nonmonic", rows: line("Zeros of y=2x^2-13x-4") },
    { name: "already equated to zero", rows: line("x^2-13x-4=0, x") },
  ],
};
