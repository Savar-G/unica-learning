import type { Range } from "../../shapes/shape";
import { rangeLimit, step, wholeAnswer, type Rows, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max: number): Range => ({ min, max });
const line = (a: number, b: number): Rows => [`${a} × ${b}=□`];
const wide = { a: range(10, 99), base: range(2, 9) };
const sheet = { ...wide, a: range(12, 99) };
const narrow = { ...wide, a: range(27, 28), base: range(3, 4) };

function operands(rows: Rows) {
  const match = rows.length === 1 && /^([1-9]\d) × ([2-9])(0?)=□$/.exec(rows[0]);
  return match ? { a: Number(match[1]), base: Number(match[2]), tens: match[3] === "0" } : null;
}

function read(rows: Rows) {
  const parsed = operands(rows);
  if (!parsed) return null;
  const { a, base, tens } = parsed;
  const small = Array.from({ length: base }, () => a).reduce((sum, part) => sum + part, 0);
  const answer = tens ? `${small}0` : String(small);
  const lines = tens ? [
    `${a} × ${base}0 = ${a} × ${base} × 10`,
    `${a} × ${base} × 10 = ${small} × 10`,
    `${small} × 10 = ${answer}`,
  ] : [`${a} × ${base} = ${answer}`];
  return {
    answer: wholeAnswer(answer),
    features: { a, base },
    widths: { characters: answer.length * 10 + (tens ? 2 : 1) },
    steps: [...lines, answer].map(text => step(text)),
  };
}

export const mulLineTenPairsRegistration: ShapeRegistration = {
  id: "mul.line-ten-pairs",
  working: "fractions",
  limits: {
    a: rangeLimit(10, 99),
    base: rangeLimit(2, 9),
  },
  read,
  ordered: {
    asked: () => true,
    lengths: count => [2, 4, 6, 8, count].filter(items => items <= count),
    next(rows, limits) {
      const current = operands(rows);
      if (!current) return null;
      const { a, base, tens } = current;
      const factors = limits.base as Range;
      if (!tens) return line(a, base * 10);
      if (base < factors.max) return line(a, base + 1);
      return a < (limits.a as Range).max ? line(a + 1, factors.min) : null;
    },
  },
  space: Array.from({ length: 90 }, (_, a) =>
    Array.from({ length: 8 }, (_, b) => [line(a + 10, b + 2), line(a + 10, (b + 2) * 10)]).flat(),
  ).flat(),
  cases: [{ name: "all pairs", limits: wide }, { name: "worksheet pairs", limits: sheet }],
  smallSpaces: [{
    name: "two multiplicands and two pairs each", limits: narrow,
    questions: [line(27, 3), line(27, 30), line(27, 4), line(27, 40), line(28, 3), line(28, 30), line(28, 4), line(28, 40)],
  }],
  witnesses: [
    { limit: "a", limits: narrow, inside: line(28, 40), outside: line(29, 40) },
    { limit: "base", limits: narrow, inside: line(27, 30), outside: line(27, 20) },
  ],
  harder: [
    { name: "same multiplicand times ten", easier: line(27, 3), harder: line(27, 30) },
    { name: "larger multiplicand", easier: line(27, 30), harder: line(28, 3) },
  ],
  examples: [{
    name: "use the preceding product", rows: line(32, 40), answer: wholeAnswer("1280"),
    steps: ["32 × 40 = 32 × 4 × 10", "32 × 4 × 10 = 128 × 10", "128 × 10 = 1280", "1280"].map(text => step(text)),
  }],
  refusedLimits: [
    { name: "a one-digit first factor", raw: { ...wide, a: range(9, 11) }, problem: "a must be from 10 to 99" },
  ],
  refusedRows: [
    { name: "reversed factors", rows: line(4, 32) },
    { name: "factor with two significant digits", rows: line(32, 42) },
    { name: "multiplicand with three digits", rows: line(320, 4) },
  ],
};
