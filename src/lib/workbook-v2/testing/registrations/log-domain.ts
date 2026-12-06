import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max: number) => ({ min, max });
const limits = { base: range(2, 8), shift: range(1, 9) };
const print = (base: number, shift: number) => `Domain of log base ${base} of (x - ${shift})`;
const rows = (base: number, shift: number) => line(print(base, shift));
const key = (boundary: number): Answer => ({
  parts: [{ name: "answer", kind: "linear-inequality", value: `x>${boundary}` }],
});
const fixtures = new Map<string, { base: number; shift: number; boundary: number }>();
for (let base = 2; base <= 8; base++) for (let shift = 1; shift <= 9; shift++) {
  // The first integer with a positive argument is one more than the excluded boundary.
  const first = Array.from({ length: 11 }, (_, i) => i).find(x => x - shift > 0)!;
  fixtures.set(print(base, shift), { base, shift, boundary: first - 1 });
}

export const logarithmDomainRegistration: ShapeRegistration = {
  id: "log.domain",
  working: "log-domain",
  limits: { base: rangeLimit(2, 8), shift: rangeLimit(1, 9) },
  read(printed) {
    const expression = expressionIn(printed) ?? "";
    const fixture = fixtures.get(expression);
    if (!fixture) return null;
    const { base, shift, boundary } = fixture;
    return {
      answer: key(boundary), widths: { characters: expression.length }, features: { base, shift },
      steps: [`x - ${shift} > 0`, `x>${boundary}`].map(said),
    };
  },
  space: [...fixtures.keys()].map(line),
  cases: [{ name: "domains of shifted logarithms", limits }],
  smallSpaces: [{
    name: "same argument, two logarithm bases",
    limits: { base: range(3, 4), shift: range(5, 5) },
    questions: [rows(3, 5), rows(4, 5)],
  }],
  witnesses: [
    { limit: "base", limits: { ...limits, base: range(2, 3) }, inside: rows(3, 5), outside: rows(4, 5) },
    { limit: "shift", limits: { ...limits, shift: range(4, 5) }, inside: rows(3, 5), outside: rows(3, 6) },
  ],
  harder: [{ name: "greater horizontal shift", easier: rows(5, 2), harder: rows(5, 6) }],
  examples: [{
    name: "positive argument of a base-five logarithm",
    rows: rows(5, 6), answer: key(6), steps: ["x - 6 > 0", "x>6"].map(said),
  }],
  refusedLimits: [{ name: "base must exceed one", raw: { ...limits, base: range(1, 4) }, problem: "base must be from 2 to 8" }],
  refusedRows: [
    { name: "undefined base", rows: rows(1, 5) },
    { name: "unsupported shift", rows: rows(5, 0) },
    { name: "different argument", rows: line("Domain of log base 5 of (x + 6)") },
  ],
};
