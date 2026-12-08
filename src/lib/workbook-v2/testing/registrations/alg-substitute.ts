import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const limits = { input: { min: -9, max: 9 }, coefficient: { min: 2, max: 9 } };
const rows = (input: number, coefficient: number) => line(`For x = ${input}, ${coefficient}x + 1`);
const answer = (n: number): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value: String(n) }] });
export const substituteRegistration: ShapeRegistration = {
  id: "alg.substitute", working: "fractions",
  limits: { input: rangeLimit(-9, 9), coefficient: rangeLimit(2, 9) },
  read(printed) {
    const match = /^For x = (0|-?[1-9]), ([2-9])x \+ 1$/.exec(expressionIn(printed) ?? "");
    if (!match) return null;
    const [input, coefficient] = match.slice(1).map(Number);
    const product = Array.from({ length: coefficient }, () => input).reduce((a, b) => a + b, 0);
    return {
      answer: answer(product + 1), features: { input, coefficient }, widths: { characters: match[0].length },
      steps: [`${coefficient} × (${input}) + 1 = ${product} + 1`, `${product} + 1 = ${product + 1}`, String(product + 1)].map(said),
    };
  },
  space: Array.from({ length: 19 }, (_, i) => Array.from({ length: 8 }, (_, j) => rows(i - 9, j + 2))).flat(),
  cases: [{ name: "all inputs", limits }],
  smallSpaces: [{ name: "double a negative input", limits: { input: { min: -2, max: -1 }, coefficient: { min: 2, max: 2 } }, questions: [rows(-2, 2), rows(-1, 2)] }],
  witnesses: [
    { limit: "input", limits: { ...limits, input: { min: -3, max: 0 } }, inside: rows(-3, 2), outside: rows(3, 2) },
    { limit: "coefficient", limits: { ...limits, coefficient: { min: 3, max: 4 } }, inside: rows(2, 3), outside: rows(2, 5) },
  ],
  harder: [{ name: "substitute a negative value", easier: rows(2, 3), harder: rows(-2, 3) }],
  examples: [{ name: "a negative value", rows: rows(-2, 3), answer: answer(-5), steps: ["3 × (-2) + 1 = -6 + 1", "-6 + 1 = -5", "-5"].map(said) }],
  refusedLimits: [{ name: "input too large", raw: { ...limits, input: { min: 0, max: 10 } }, problem: "input must be from -9 to 9" }],
  refusedRows: [{ name: "unbound variable", rows: line("For y = 3, 2x + 1") }],
};
