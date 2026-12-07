import { groupsOf, r, remainderLimit, span } from "../division-facts";
import { expressionIn, line, said } from "../fraction-facts";
import { oftenWide, rangeLimit, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";

const WIDE = { dividend: r(12, 999), divisor: r(2, 9), remainder: "any" };
const divisionRemainder = remainderLimit();
const remainder = {
  ...divisionRemainder,
  allows: (left: unknown, limit: unknown) => divisionRemainder.allows({ left, parts: limit === "none" ? 1 : 2 }, limit),
};
const rowsOf = (q: number, d: number, left: number) => line(`${q}×${d}+${left}`);
const answerOf = (n: number) => ({ parts: [{ name: "answer", kind: "whole-number" as const, value: String(n) }] });

function read(rows: Rows) {
  const match = /^(\d+) *× *(\d) *\+ *(\d)$/.exec(expressionIn(rows) ?? "");
  if (!match || !/^[1-9]\d{0,2}$/.test(match[1])) return null;
  const [q, divisor, left] = match.slice(1).map(Number);
  if (divisor < 2 || divisor > 9 || left >= divisor) return null;
  const grouped = Array.from({ length: divisor }, () => q).reduce((sum, group) => sum + group, 0);
  const dividend = grouped + left;
  if (dividend < 12 || dividend > 999) return null;
  return {
    answer: answerOf(dividend), features: { dividend, divisor, remainder: left },
    widths: { characters: match[0].length },
    steps: [`${q} × ${divisor} = ${grouped}`, `${grouped} + ${left} = ${dividend}`, String(dividend)].map(said),
  };
}

function measuredLimits(limits: Limits) {
  const { dividend, divisor } = limits as typeof WIDE;
  const candidates = span(dividend.min, dividend.max).flatMap(n => span(divisor.min, divisor.max).flatMap(d => {
    const [q, left] = groupsOf(n, d);
    return remainder.allows(left, limits.remainder) ? [{ rows: rowsOf(q, d, left), width: String(q).length }] : [];
  }));
  const widest = candidates.reduce((most, entry) => !most || entry.width > most.width ? entry : most, candidates[0]);
  return { count: candidates.length, easiest: candidates[0]?.rows ?? [], hardest: candidates.at(-1)?.rows ?? [], widest: widest?.rows ?? [] };
}
const spaces = new WeakMap<Limits, ReturnType<typeof measuredLimits>>();
function space(limits: Limits) {
  const found = spaces.get(limits);
  if (found) return found;
  const summary = measuredLimits(limits);
  spaces.set(limits, summary);
  return summary;
}

export const divCheckRegistration: ShapeRegistration = {
  id: "div.check", working: "fractions",
  limits: { dividend: oftenWide(rangeLimit(12, 999), WIDE.dividend), divisor: oftenWide(rangeLimit(2, 9), WIDE.divisor), remainder: oftenWide(remainder, "any") },
  read,
  space: { count: l => space(l).count, easiest: l => space(l).easiest, hardest: l => space(l).hardest, widest: l => space(l).widest },
  cases: [
    { name: "all remainders", limits: WIDE },
    { name: "zero remainder still prints + 0", limits: { ...WIDE, remainder: "none" } },
    { name: "remainder in a range", limits: { ...WIDE, remainder: r(2, 3) } },
  ],
  smallSpaces: [{ name: "check consecutive dividends", limits: { ...WIDE, dividend: r(25, 27), divisor: r(3, 3) }, questions: [rowsOf(8, 3, 1), rowsOf(8, 3, 2), rowsOf(9, 3, 0)] }],
  witnesses: [
    { limit: "dividend", limits: { ...WIDE, dividend: r(25, 27) }, inside: rowsOf(8, 3, 1), outside: rowsOf(10, 3, 1) },
    { limit: "divisor", limits: { ...WIDE, divisor: r(3, 4) }, inside: rowsOf(8, 3, 1), outside: rowsOf(8, 6, 1) },
    { limit: "remainder", limits: { ...WIDE, remainder: "some" }, inside: rowsOf(8, 3, 1), outside: rowsOf(8, 3, 0) },
  ],
  harder: [{ name: "a larger dividend", easier: rowsOf(8, 3, 1), harder: rowsOf(80, 3, 1) }],
  examples: [{ name: "multiply and add", rows: rowsOf(21, 4, 2), answer: answerOf(86), steps: ["21 × 4 = 84", "84 + 2 = 86", "86"].map(said) }],
  refusedLimits: [{ name: "no zero remainder", raw: { ...WIDE, dividend: r(25, 25), divisor: r(3, 3), remainder: "none" }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "remainder equals divisor", rows: rowsOf(8, 3, 3) },
    { name: "subtraction instead of addition", rows: line("8 × 3 - 1") },
    { name: "missing remainder", rows: line("8 × 3") },
  ],
};
