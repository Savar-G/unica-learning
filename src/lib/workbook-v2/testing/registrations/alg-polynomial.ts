import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const operations = ["collect", "monomials", "polynomials", "factor", "factor-letter"];
const limits = { first: { min: 2, max: 4 }, second: { min: 2, max: 4 }, operation: "any" };
const answer = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const questions = Array.from({ length: 3 }, (_, i) => Array.from({ length: 3 }, (_, j) => {
  const a = i + 2, b = j + 2;
  return [
    { a, b, operation: "factor-letter", text: `Factor ${a}x^2 + ${a*b}x`, value: `${a}x(x+${b})` },
    { a, b, operation: "factor", text: `Factor ${a}x + ${a * b}`, value: `${a}(x+${b})` },
    { a, b, operation: "collect", text: `${a}x + ${b}x`, value: `${a + b}x` },
    { a, b, operation: "monomials", text: `${a}x × ${b}x`, value: `${a * b}x^2` },
    { a, b, operation: "polynomials", text: `(x + ${a})(x + ${b})`, value: `x^2+${a + b}x+${a * b}` },
  ];
})).flat(2);
const byText = new Map(questions.map(q => [q.text, q]));
export const polynomialRegistration: ShapeRegistration = {
  id: "alg.polynomial", working: "polynomial",
  limits: { first: rangeLimit(2, 4), second: rangeLimit(2, 4), operation: choiceLimit(operations, "any") },
  read(rows) {
    const q = byText.get(expressionIn(rows) ?? "");
    return q ? { features: { first: q.a, second: q.b, operation: q.operation }, widths: { characters: Math.max(q.text.length, q.value.length) },
      answer: answer(q.value), steps: [`${q.text.replace(/^Factor /, "")} = ${q.value}`, q.value].map(said) } : null;
  },
  space: questions.map(q => line(q.text)), cases: [{ name: "all operations", limits }],
  smallSpaces: [{ name: "two equal terms", limits: { first: { min: 2, max: 2 }, second: { min: 2, max: 2 }, operation: "collect" }, questions: [line("2x + 2x")] }],
  witnesses: [
    { limit: "first", limits: { ...limits, first: { min: 2, max: 2 } }, inside: line("2x + 3x"), outside: line("3x + 3x") },
    { limit: "second", limits: { ...limits, second: { min: 2, max: 2 } }, inside: line("3x + 2x"), outside: line("3x + 3x") },
    { limit: "operation", limits: { ...limits, operation: "collect" }, inside: line("3x + 2x"), outside: line("3x × 2x") },
  ],
  harder: [{ name: "expand two brackets", easier: line("2x × 3x"), harder: line("(x + 2)(x + 3)") }],
  examples: [{ name: "two brackets", rows: line("(x + 2)(x + 3)"), answer: answer("x^2+5x+6"), steps: ["(x + 2)(x + 3) = x^2+5x+6", "x^2+5x+6"].map(said) }],
  refusedLimits: [{ name: "zero coefficient", raw: { ...limits, first: { min: 0, max: 2 } }, problem: "first must be from 2 to 4" }],
  refusedRows: [{ name: "missing a bracket", rows: line("(x + 2)(x + 3") }],
};
