import { expressionIn, fractionAnswer, line, said, simplest } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max: number) => ({ min, max });
const limits = { start: range(0, 6), span: range(1, 6), divisor: range(1, 6), direction: "either" };
const print = (lower: number, upper: number, divisor: number) =>
  `∫[${lower},${upper}] ${divisor === 1 ? "x" : `x⁄${divisor}`} dx`;
const rows = (lower: number, upper: number, divisor: number) => line(print(lower, upper, divisor));

const known = new Map<string, { lower: number; upper: number; divisor: number; total: bigint }>();
for (let low = 0; low <= 6; low++) {
  let total = BigInt(0);
  for (let high = low + 1; high <= low + 6; high++) {
    // Each unit strip has the sum of its two edge heights over twice the divisor.
    total += BigInt(2 * high - 1);
    for (let divisor = 1; divisor <= 6; divisor++) {
      known.set(print(low, high, divisor), { lower: low, upper: high, divisor, total });
      known.set(print(high, low, divisor), { lower: high, upper: low, divisor, total });
    }
  }
}

export const linearIntegralRegistration: ShapeRegistration = {
  id: "integral.linear-definite",
  working: "fractions",
  limits: { start: rangeLimit(0, 6), span: rangeLimit(1, 6), divisor: rangeLimit(1, 6), direction: choiceLimit(["forward", "reverse"], "either") },
  read(printed) {
    const fixture = known.get(expressionIn(printed) ?? "");
    if (!fixture) return null;
    const { lower, upper, divisor, total } = fixture;
    const forward = lower < upper;
    const bottom = 2 * divisor;
    const value = (forward ? "" : "-") + simplest([total, BigInt(bottom)]);
    const endpoints = [lower, upper].sort((a, b) => b - a).map(x => `${x * x}/${bottom}`).join(" - ");
    const difference = forward ? endpoints : `-(${endpoints})`;
    return {
      answer: fractionAnswer("fraction", value), widths: { characters: value.length },
      features: { start: Math.min(lower, upper), span: Math.abs(upper - lower), divisor, direction: forward ? "forward" : "reverse" },
      steps: [`${difference} = ${value}`, value].map(said),
    };
  },
  space: [...known.keys()].map(line),
  cases: [{ name: "definite integrals in both directions", limits }],
  smallSpaces: [{
    name: "swap the bounds on the same integrand",
    limits: { start: range(1, 1), span: range(2, 2), divisor: range(2, 2), direction: "either" },
    questions: [rows(1, 3, 2), rows(3, 1, 2)],
  }],
  witnesses: [
    { limit: "start", limits: { ...limits, start: range(1, 1) }, inside: rows(1, 3, 2), outside: rows(0, 2, 2) },
    { limit: "span", limits: { ...limits, span: range(2, 2) }, inside: rows(1, 3, 2), outside: rows(1, 4, 2) },
    { limit: "divisor", limits: { ...limits, divisor: range(2, 2) }, inside: rows(1, 3, 2), outside: rows(1, 3, 3) },
    { limit: "direction", limits: { ...limits, direction: "forward" }, inside: rows(1, 3, 2), outside: rows(3, 1, 2) },
  ],
  harder: [{ name: "reversed bounds", easier: rows(2, 6, 3), harder: rows(6, 2, 3) }],
  examples: [
    { name: "fractional integrand", rows: rows(2, 6, 3), answer: fractionAnswer("fraction", "5 1/3"), steps: ["36/6 - 4/6 = 5 1/3", "5 1/3"].map(said) },
    { name: "reversed bounds", rows: rows(3, 0, 1), answer: fractionAnswer("fraction", "-4 1/2"), steps: ["-(9/2 - 0/2) = -4 1/2", "-4 1/2"].map(said) },
  ],
  refusedLimits: [{ name: "zero span", raw: { ...limits, span: range(0, 2) }, problem: "span must be from 1 to 6" }],
  refusedRows: [
    { name: "equal bounds outside practice range", rows: rows(2, 2, 1) },
    { name: "upper bound outside practice range", rows: rows(2, 9, 2) },
    { name: "wrong integrand", rows: line("∫[2,3] x^2 dx") },
  ],
};
