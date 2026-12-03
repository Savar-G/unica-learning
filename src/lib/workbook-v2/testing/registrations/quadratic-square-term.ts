import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const row = (h: number) => line(`Perfect square x^2+${h + h}x+c, c`);
const numbers = Array.from({ length: 24 }, (_, i) => i + 1);
const key = (h: number): Answer => ({
  parts: [{ name: "answer", kind: "whole-number", value: String(h * h) }],
});
const steps = (h: number) => [`${2 * h} ÷ 2 = ${h}`, `${h} × ${h} = ${h * h}`, String(h * h)].map(said);
export const squareTermFacts: ShapeRegistration = {
  id: "quadratic.square-term",
  working: "fractions",
  limits: { half: rangeLimit(1, 24) },
  space: numbers.map(row),
  read(rows) {
    const h = numbers.find((n) => row(n)[0] === rows[0]);
    const text = expressionIn(rows);
    return h && text
      ? { answer: key(h), steps: steps(h), features: { half: h }, widths: { characters: text.length } }
      : null;
  },
  cases: [{ name: "all positive shifts", limits: { half: { min: 1, max: 24 } } }],
  smallSpaces: [{ name: "two shifts", limits: { half: { min: 6, max: 7 } }, questions: [row(6), row(7)] }],
  witnesses: [{ limit: "half", limits: { half: { min: 2, max: 3 } }, inside: row(2), outside: row(4) }],
  examples: [{ name: "missing constant", rows: row(7), answer: key(7), steps: steps(7) }],
  harder: [{ name: "larger coefficient", easier: row(2), harder: row(10) }],
  refusedRows: [{ name: "odd coefficient", rows: line("Perfect square x^2+7x+c, c") }],
  refusedLimits: [
    { name: "zero shift", raw: { half: { min: 0, max: 1 } }, problem: "half must be from 1 to 24" },
  ],
};
