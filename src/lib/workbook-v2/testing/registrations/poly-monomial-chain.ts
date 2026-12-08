import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const range = { min: 2, max: 18 };
const prompt = (factor: number) => `(${factor} x^3 × 6 x^2) ÷ 3 x`;
function facts(factor: number, multiplied: number, divided: number) {
  const result = `${divided}x^4`;
  const answer: Answer = { parts: [{ name: "answer", kind: "simplified-expression", value: result }] };
  const steps = [
    `${factor}x^3 × 6x^2 = ${multiplied}x^5`,
    "3 + 2 - 1 = 4",
    `${multiplied}x^5 ÷ (3x) = ${result}`,
    result,
  ].map(said);
  return { answer, steps, features: { n: factor }, widths: { characters: prompt(factor).length, result: result.length } };
}

const space = new Map(Array.from({ length: 17 }, (_, i) => {
  const factor = i + 2;
  return [prompt(factor), facts(factor, factor * 6, factor + factor)];
}));
const rows = (factor: number) => line(prompt(factor));
const example = facts(7, 42, 14);

export const monomialChainFacts: ShapeRegistration = {
  id: "poly.monomial-chain",
  working: "monomial-products",
  limits: { n: rangeLimit(2, 18) },
  read: printed => space.get(expressionIn(printed) ?? "") ?? null,
  space: [...space.keys()].map(line),
  cases: [{ name: "multiply a product then divide by a monomial", limits: { n: range } }],
  smallSpaces: [{ name: "two first factors", limits: { n: { min: 7, max: 8 } }, questions: [rows(7), rows(8)] }],
  witnesses: [{ limit: "n", limits: { n: { min: 5, max: 8 } }, inside: rows(7), outside: rows(9) }],
  harder: [{ name: "larger coefficients", easier: rows(4), harder: rows(18) }],
  examples: [{ name: "add powers before subtracting the divisor power", rows: rows(7), answer: example.answer, steps: example.steps }],
  refusedLimits: [{ name: "outside the first-factor range", raw: { n: { min: 2, max: 19 } }, problem: "n must be from 2 to 18" }],
  refusedRows: [
    { name: "division replaced with multiplication", rows: line("(7 x^3 × 6 x^2) × 3 x") },
    { name: "zero divisor", rows: line("(7 x^3 × 6 x^2) ÷ 0 x") },
    { name: "wrong divisor degree", rows: line("(7 x^3 × 6 x^2) ÷ 3 x^2") },
    { name: "outside the first-factor range", rows: rows(19) },
  ],
};
