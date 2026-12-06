import { readRoot, rootRows } from "../absolute-square-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const row = (n: number) => rootRows(`− ${n}`, n);
const limits = { size: { min: 2, max: 15 } };
const read = (rows: readonly string[]) => readRoot(rows, true);
const example = row(8);
const { answer, steps } = read(example)!;

export const correctNegativeSquareRootFacts: ShapeRegistration = {
  id: "root.correct-negative-square",
  working: "fractions",
  limits: { size: rangeLimit(2, 15) },
  read,
  space: Array.from({ length: 14 }, (_, i) => row(i + 2)),
  cases: [{ name: "correct a negative proposed root", limits }],
  smallSpaces: [{
    name: "two neighboring inputs",
    limits: { size: { min: 11, max: 12 } }, questions: [row(11), row(12)],
  }],
  witnesses: [{
    limit: "size", limits: { size: { min: 4, max: 8 } }, inside: row(8), outside: row(9),
  }],
  harder: [{ name: "larger magnitude", easier: row(3), harder: row(12) }],
  examples: [{ name: "keep the incorrect claim visible", rows: example, answer, steps }],
  refusedLimits: [{ name: "above the correction range", raw: { size: { min: 2, max: 16 } }, problem: "size must be from 2 to 15" }],
  refusedRows: [
    { name: "bare evaluation", rows: rootRows("− 8") },
    { name: "different proposed value", rows: rootRows("− 8", 6) },
  ],
};
