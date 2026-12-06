import { answerOf, groupsOf, numbersOf, q, r, remainderLimit, rowsOf, withEnd } from "../division-facts";
import { oftenWide, rangeLimit, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";

const WIDE = { dividend: r(12, 999), divisor: r(2, 9), remainder: "any" };
const remainder = remainderLimit();

function read(rows: Rows) {
  const numbers = numbersOf(rows);
  if (!numbers || numbers.form !== "bracket" || numbers.dividend < 12 || numbers.dividend > 999 || numbers.divisor < 2 || numbers.divisor > 9) return null;
  const { dividend, divisor, parts } = numbers;
  const [quotient, left] = groupsOf(dividend, divisor);
  if (parts === 1 && left !== 0) return null;
  const used = dividend - left;
  return {
    answer: answerOf(numbers, quotient, left),
    features: { dividend, divisor, remainder: { parts, left } },
    widths: { inner: String(dividend).length, quotient: String(quotient).length },
    steps: withEnd(numbers, `${divisor} × ${quotient} = ${used}`, `${used} ÷ ${divisor} = ${quotient}`,
      ...(parts === 2 ? [`${dividend} - ${used} = ${left}`] : [])),
  };
}

function measure(limits: Limits) {
  const { dividend, divisor } = limits as typeof WIDE;
  const parts = limits.remainder === "none" ? 1 : 2;
  let count = 0, low = Infinity, high = -Infinity, maxWidth = -1;
  let easiest: Rows = [], hardest: Rows = [], widest: Rows = [];
  for (let d = divisor.min; d <= divisor.max; d++) {
    for (let left = 0; left < d; left++) {
      if (!remainder.allows({ parts, left }, limits.remainder)) continue;
      const min = Math.ceil((dividend.min - left) / d), max = Math.floor((dividend.max - left) / d);
      for (let n = min; n <= max; n++) {
        const inner = d * n + left;
        const printed = () => rowsOf({ dividend: inner, divisor: d, parts, form: "bracket" });
        count++;
        const difficulty = inner;
        if (difficulty < low) { low = difficulty; easiest = printed(); }
        if (difficulty > high) { high = difficulty; hardest = printed(); }
        const width = String(inner).length * 10 + String(n).length;
        if (width > maxWidth) { maxWidth = width; widest = printed(); }
      }
    }
  }
  return { count, easiest, hardest, widest };
}

const cache = new WeakMap<Limits, ReturnType<typeof measure>>();
function space(limits: Limits) {
  const found = cache.get(limits);
  if (found) return found;
  const result = measure(limits);
  cache.set(limits, result);
  return result;
}

export const divMentalBracketRegistration: ShapeRegistration = {
  id: "div.mental-bracket", working: "lines",
  limits: {
    dividend: oftenWide(rangeLimit(12, 999), WIDE.dividend),
    divisor: oftenWide(rangeLimit(2, 9), WIDE.divisor),
    remainder: oftenWide(remainder, "any"),
  },
  read,
  space: {
    count: l => space(l).count, easiest: l => space(l).easiest, hardest: l => space(l).hardest, widest: l => space(l).widest,
  },
  cases: [
    { name: "exact mental division", limits: { ...WIDE, remainder: "none" } },
    { name: "positive remainder", limits: { ...WIDE, remainder: "some" } },
    { name: "remainders in a narrow range", limits: { ...WIDE, remainder: r(2, 4) } },
  ],
  smallSpaces: [
    { name: "consecutive dividends", limits: { ...WIDE, dividend: r(20, 22), divisor: r(3, 3) }, questions: [q("3)20 R"), q("3)21 R"), q("3)22 R")] },
  ],
  witnesses: [
    { limit: "dividend", limits: { ...WIDE, dividend: r(20, 30) }, inside: q("3)24 R"), outside: q("3)32 R") },
    { limit: "divisor", limits: { ...WIDE, divisor: r(3, 5) }, inside: q("4)39 R"), outside: q("6)39 R") },
    { limit: "remainder", limits: { ...WIDE, remainder: "some" }, inside: q("4)39 R"), outside: q("4)40 R") },
  ],
  harder: [{ name: "a larger dividend", easier: q("3)18 R"), harder: q("3)618 R") }],
  examples: [
    { name: "find the part used and the amount left", rows: q("4)39 R"),
      answer: answerOf({ dividend: 39, divisor: 4, form: "bracket", parts: 2 }, 9, 3),
      steps: withEnd({ dividend: 39, divisor: 4, form: "bracket", parts: 2 }, "4 × 9 = 36", "36 ÷ 4 = 9", "39 - 36 = 3") },
  ],
  refusedLimits: [{ name: "no exact quotient", raw: { ...WIDE, dividend: r(39, 39), divisor: r(4, 4), remainder: "none" }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "horizontal", rows: q("39÷4 R") },
    { name: "a missing remainder answer area", rows: q("4)39") },
    { name: "two divisor digits", rows: q("14)39 R") },
  ],
};
