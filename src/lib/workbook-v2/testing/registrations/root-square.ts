import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";
const rows = (n: number) => line(`Square root of ${n}`);
const key = (n: number): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value: String(n) }] });
const squares = Array.from({ length: 31 }, (_, n) => n * n);
export const squareRootRegistration: ShapeRegistration = {
  id: "root.square", working: "root", limits: { root: rangeLimit(0, 30) },
  read(lines) {
    const text = expressionIn(lines) ?? "", n = squares.findIndex(value => text === `Square root of ${value}`);
    if (n < 0) return null;
    return { answer: key(n), features: { root: n }, widths: { characters: text.length }, steps: [`${n} × ${n} = ${squares[n]}`, String(n)].map(said) };
  },
  space: squares.map(rows), cases: [{ name: "perfect squares", limits: { root: { min: 0, max: 30 } } }],
  smallSpaces: [{ name: "first squares", limits: { root: { min: 0, max: 2 } }, questions: [rows(0), rows(1), rows(4)] }],
  witnesses: [{ limit: "root", limits: { root: { min: 2, max: 4 } }, inside: rows(9), outside: rows(25) }],
  harder: [{ name: "a larger square", easier: rows(4), harder: rows(64) }],
  examples: [{ name: "square of seven", rows: rows(49), answer: key(7), steps: ["7 × 7 = 49", "7"].map(said) }],
  refusedLimits: [{ name: "negative principal root", raw: { root: { min: -1, max: 4 } }, problem: "root must be from 0 to 30" }],
  refusedRows: [{ name: "irrational root", rows: rows(3) }, { name: "outside the space", rows: rows(961) }],
};
