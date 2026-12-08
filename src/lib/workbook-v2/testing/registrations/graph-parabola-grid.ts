import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";
const range = { min: -6, max: 6 };
const limits = { x: range, y: range };
const offset = (n: number) => n > 0 ? "+" + n : n < 0 ? String(n) : "";
const rows = (x: number, y: number) => line(`Graph y=x^2${x ? offset(-2*x)+"x" : ""}${offset(y+x*x)}; vertex`);
const key = (x: number, y: number): Answer => ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] });
export const parabolaGridRegistration: ShapeRegistration = {
  id: "graph.parabola-grid", working: "fractions", limits: { x: rangeLimit(-6, 6), y: rangeLimit(-6, 6) },
  read(lines) {
    const text = expressionIn(lines) ?? "";
    const m = /^Graph y=x\^2(?:([+-]\d+)x)?([+-]\d+)?; vertex$/.exec(text);
    if (!m) return null;
    const linear = Number(m[1] ?? 0), constant = Number(m[2] ?? 0);
    const x = -linear / 2, y = constant - linear**2 / 4;
    if (!Number.isInteger(x) || Math.abs(x)>6 || Math.abs(y)>6 || rows(x,y)[0] !== lines[0]) return null;
    return { features: {x,y}, widths: {characters:text.length}, answer:key(x,y),
      steps:[`(${linear}) ÷ 2 = ${-x}`, `(${-x}) × (${-x}) = ${x*x}`, `0 - (${-x}) = ${x}`, `(${constant}) - ${x*x} = ${y}`, `(${x}, ${y})`].map(said) };
  },
  space: Array.from({ length: 13 }, (_, i) => Array.from({ length: 13 }, (_, j) => rows(i - 6, j - 6))).flat(),
  cases: [{ name: "all pairs", limits }],
  smallSpaces: [{ name: "one fixed coordinate", limits: { x: { min: 3, max: 3 }, y: { min: -1, max: 0 } }, questions: [rows(3, -1), rows(3, 0)] }],
  witnesses: [
    { limit: "x", limits: { ...limits, x: { min: 0, max: 1 } }, inside: rows(0, 1), outside: rows(2, 1) },
    { limit: "y", limits: { ...limits, y: { min: 0, max: 1 } }, inside: rows(1, 1), outside: rows(1, 2) },
  ],
  harder: [{ name: "larger constants", easier: rows(1, 1), harder: rows(5, 3) }],
  examples: [{ name: "one negative coordinate", rows: rows(3, -2), answer: key(3, -2), steps: ["(-6) ÷ 2 = -3", "(-3) × (-3) = 9", "0 - (-3) = 3", "(7) - 9 = -2", "(3, -2)"].map(said) }],
  refusedLimits: [{ name: "out-of-range coordinate", raw: { ...limits, x: { min: 10, max: 10 } }, problem: "x must be from -6 to 6" }],
  refusedRows: [{ name: "noninteger solution", rows: line("Graph y=x^2+3x; vertex") }],
};
