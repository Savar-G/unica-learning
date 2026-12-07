import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";
const range = { min: -9, max: 9 };
const limits = { x: range, y: range };
const rows = (x: number, y: number) => line(`x+y=${x + y}, x-y=${x - y}, (x,y)`);
const key = (x: number, y: number): Answer => ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] });
export const pairRegistration: ShapeRegistration = {
  id: "sys2.solve", working: "fractions", limits: { x: rangeLimit(-9, 9), y: rangeLimit(-9, 9) },
  read(lines) {
    const text = expressionIn(lines) ?? "";
    const m = /^x\+y=(0|-?[1-9]\d?), x-y=(0|-?[1-9]\d?), \(x,y\)$/.exec(text);
    if (!m) return null;
    const [sum, difference] = m.slice(1).map(Number);
    const y = (sum - difference) / 2, x = difference + y;
    if (!Number.isInteger(y) || Math.abs(y) > 9 || Math.abs(x) > 9) return null;
    return { features: { x, y }, widths: { characters: text.length }, answer: key(x, y),
      steps: [`((${sum}) + (${difference})) ÷ 2 = ${x}`, `(${sum}) - (${x}) = ${y}`, `(${x}, ${y})`].map(said) };
  },
  space: Array.from({ length: 19 }, (_, i) => Array.from({ length: 19 }, (_, j) => rows(i - 9, j - 9))).flat(),
  cases: [{ name: "all pairs", limits }],
  smallSpaces: [{ name: "one fixed coordinate", limits: { x: { min: 3, max: 3 }, y: { min: -1, max: 0 } }, questions: [rows(3, -1), rows(3, 0)] }],
  witnesses: [
    { limit: "x", limits: { ...limits, x: { min: 0, max: 1 } }, inside: rows(0, 1), outside: rows(2, 1) },
    { limit: "y", limits: { ...limits, y: { min: 0, max: 1 } }, inside: rows(1, 1), outside: rows(1, 2) },
  ],
  harder: [{ name: "larger constants", easier: rows(1, 1), harder: rows(5, 3) }],
  examples: [{ name: "one negative coordinate", rows: rows(3, -2), answer: key(3, -2), steps: ["((1) + (5)) ÷ 2 = 3", "(1) - (3) = -2", "(3, -2)"].map(said) }],
  refusedLimits: [{ name: "out-of-range coordinate", raw: { ...limits, x: { min: 10, max: 10 } }, problem: "x must be from -9 to 9" }],
  refusedRows: [{ name: "noninteger solution", rows: line("x+y=1, x-y=0, (x,y)") }],
};
