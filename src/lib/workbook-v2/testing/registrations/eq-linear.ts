import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const limits = { solution: { min: -9, max: 9 }, coefficient: { min: 2, max: 9 } };
const rows = (solution: number, coefficient: number) => line(`${coefficient}x + 1 = ${solution * coefficient + 1}, x`);
const answer = (n: number): Answer => ({ parts: [{ name: "x", kind: "signed-number", value: String(n) }] });
export const linearRegistration: ShapeRegistration = {
  id: "eq.linear", working: "fractions",
  limits: { solution: rangeLimit(-9, 9), coefficient: rangeLimit(2, 9) },
  read(printed) {
    const match = /^([2-9])x \+ 1 = (0|-?[1-9]\d?), x$/.exec(expressionIn(printed) ?? "");
    if (!match) return null;
    const [coefficient, right] = match.slice(1).map(Number);
    const solution = (right - 1) / coefficient;
    if (!Number.isInteger(solution) || Math.abs(solution) > 9) return null;
    return {
      answer: answer(solution), features: { solution, coefficient }, widths: { characters: match[0].length },
      steps: [`(${right}) - 1 = ${right - 1}`, `(${right - 1}) ÷ ${coefficient} = ${solution}`, String(solution)].map(said),
    };
  },
  space: Array.from({ length: 19 }, (_, i) => Array.from({ length: 8 }, (_, j) => rows(i - 9, j + 2))).flat(),
  cases: [{ name: "all solutions", limits }],
  smallSpaces: [{ name: "negative solutions", limits: { solution: { min: -2, max: -1 }, coefficient: { min: 2, max: 2 } }, questions: [rows(-2, 2), rows(-1, 2)] }],
  witnesses: [
    { limit: "solution", limits: { ...limits, solution: { min: -3, max: 0 } }, inside: rows(-3, 2), outside: rows(3, 2) },
    { limit: "coefficient", limits: { ...limits, coefficient: { min: 3, max: 4 } }, inside: rows(2, 3), outside: rows(2, 5) },
  ],
  harder: [{ name: "negative solution", easier: rows(2, 3), harder: rows(-2, 3) }],
  examples: [{ name: "a negative value", rows: rows(-2, 3), answer: answer(-2), steps: ["(-5) - 1 = -6", "(-6) ÷ 3 = -2", "-2"].map(said) }],
  refusedLimits: [{ name: "solution too large", raw: { ...limits, solution: { min: 0, max: 10 } }, problem: "solution must be from -9 to 9" }],
  refusedRows: [{ name: "unbound variable", rows: line("For y = 3, 2x + 1") }],
};
