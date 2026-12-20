import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max = min) => ({ min, max });
const limits = { h: range(-3, 3), k: range(-3, 3), a: range(1, 3) };
const rows = (h: number, k: number, a: number): Rows => line(`Vertex (${h}, ${k}), point (${h + 2}, ${k + 4 * a}); y`);
const seq = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);

function read(input: Rows) {
  const set = /^Vertex \((-?\d), (-?\d)\), point \((-?\d), (-?\d{1,2})\); y$/.exec(expressionIn(input) ?? "");
  if (!set) return null;
  const [h, k, x, y] = set.slice(1).map(Number);
  if (x !== h + 2 || Math.abs(h) > 3 || Math.abs(k) > 3) return null;
  const a = [1, 2, 3].find(m => k + m * (x - h) ** 2 === y);
  if (a === undefined) return null;
  const terms = [[a, "x^2"], [-2 * a * h, "x"], [k + a * h ** 2, ""]] as const;
  const value = terms.filter(([co]) => co !== 0).map(([co, variable], i) => {
    const magnitude = Math.abs(co) === 1 && variable ? "" : String(Math.abs(co));
    return (co < 0 ? "-" : i ? "+" : "") + magnitude + variable;
  }).join("");
  const answer: Answer = { parts: [{ name: "answer", kind: "simplified-expression", value }] };
  return { answer, features: { h, k, a }, widths: { answer: value.length },
    steps: [said(`(${y} - (${k})) ÷ 4 = ${a}`), said(value)] };
}

const example = rows(1, -1, 2);
const worked = read(example)!;
export const parabolaFromVertexFacts: ShapeRegistration = {
  id: "parabola.from-vertex", working: "parabola-rule",
  limits: { h: rangeLimit(-3, 3), k: rangeLimit(-3, 3), a: rangeLimit(1, 3) },
  space: seq(-3, 3).flatMap(h => seq(-3, 3).flatMap(k => seq(1, 3).map(a => rows(h, k, a)))),
  read,
  cases: [{ name: "vertex and distinct point", limits }],
  smallSpaces: [{ name: "two heights", limits: { h: range(1), k: range(-1, 0), a: range(2) }, questions: [example, rows(1, 0, 2)] }],
  witnesses: [
    { limit: "h", limits: { ...limits, h: range(1) }, inside: example, outside: rows(2, -1, 2) },
    { limit: "k", limits: { ...limits, k: range(-1) }, inside: example, outside: rows(1, 0, 2) },
    { limit: "a", limits: { ...limits, a: range(2) }, inside: example, outside: rows(1, -1, 3) },
  ],
  harder: [{ name: "greater horizontal shift and factor", easier: rows(0, 0, 1), harder: example }],
  examples: [{ name: "solve the leading coefficient", rows: example, answer: worked.answer, steps: worked.steps }],
  refusedRows: [{ name: "both points are the vertex", rows: line("Vertex (1, 3), point (1, 3); y") }],
  refusedLimits: [{ name: "zero leading coefficient", raw: { ...limits, a: range(0) }, problem: "a must be from 1 to 3" }],
};
