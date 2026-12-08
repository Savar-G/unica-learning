import { answerOf, divisionLines, groupsOf, numbersOf, q, r, rowsOf, span, withEnd } from "../division-facts";
import { choiceLimit, oftenWide, rangeLimit, setLimit, type Limits, type Printed, type ShapeRegistration } from "../shape-registration";

const wide = {
  dividend: r(10, 999),
  divisor: r(10, 99),
  quotient: r(1, 99),
  divisorOnes: span(0, 9),
  remainder: "any",
  remainderSize: "any",
  quotientZero: "any",
  estimate: "any",
};

const estimate = (dividend: number, divisor: number, quotient: number) => {
  const tens = divisor - divisor % 10;
  const mark = divisor % 10;
  const trial = mark === 5 ? divisor : mark < 5 ? tens : tens + 10;
  return Math.min(9, groupsOf(dividend, trial)[0]) - quotient;
};

function read(rows: readonly string[]): Printed | null {
  const numbers = numbersOf(rows);
  if (!numbers || numbers.form !== "bracket" || numbers.divisor < 10 || numbers.divisor > 99 || numbers.dividend > 999) return null;
  const { dividend, divisor, parts } = numbers;
  const [quotient, left] = groupsOf(dividend, divisor);
  if (quotient < 1 || quotient > 99 || (parts === 1 && left !== 0)) return null;
  return {
    answer: answerOf(numbers, quotient, left),
    features: {
      dividend, divisor, quotient,
      divisorOnes: divisor % 10,
      remainder: { left, parts },
      remainderSize: { first: left, last: divisor - left },
      quotientZero: String(quotient),
      estimate: quotient > 9 ? null : estimate(dividend, divisor, quotient),
    },
    widths: { inside: String(dividend).length, work: String(quotient).length },
    steps: divisionLines(numbers, quotient, left),
  };
}

const remainder = {
  ...choiceLimit(["none", "some"], "any"),
  allows: (feature: unknown, mode: unknown) => {
    const { left, parts } = feature as { left: number; parts: number };
    return mode === "none" ? parts === 1 && left === 0 : parts === 2 && (mode === "any" || left > 0);
  },
};

const remainderSize = {
  ...choiceLimit(["small", "near-divisor"], "any"),
  allows: (feature: unknown, mode: unknown) => {
    const { first, last } = feature as { first: number; last: number };
    return mode === "any" || (mode === "small" ? first <= 4 : last <= 4);
  },
};
const quotientZero = {
  ...choiceLimit(["contains-zero", "ends-in-zero"], "any"),
  allows: (feature: unknown, mode: unknown) => mode === "any" || (typeof feature === "string" && (mode === "ends-in-zero" ? feature.endsWith("0") : feature.includes("0"))),
};
const estimates = {
  ...choiceLimit(["exact", "one-high", "one-low", "needs-correction"], "any"),
  allows: (delta: unknown, mode: unknown) => {
    if (mode === "any") return true;
    if (typeof delta !== "number") return false;
    return mode === "needs-correction" ? delta !== 0 : delta === (mode === "exact" ? 0 : mode === "one-high" ? 1 : -1);
  },
};

// Count each remainder separately: every possible dividend with that remainder is
// one multiple of the divisor plus the remainder. Unrestricted quotients count in bulk.
function measure(limits: Limits) {
  const { dividend, divisor, quotient, divisorOnes } = limits as typeof wide;
  const parts = limits.remainder === "none" ? 1 : 2;
  let count = 0;
  let easiest = { dividend: Infinity, divisor: 0 };
  let hardest = { dividend: -Infinity, divisor: 0 };
  let widest = hardest;
  let width = 0;
  const add = (d: number, left: number, low: number, high: number) => {
    const first = d * low + left;
    const last = d * high + left;
    count += high - low + 1;
    if (first < easiest.dividend) easiest = { dividend: first, divisor: d };
    if (last > hardest.dividend) hardest = { dividend: last, divisor: d };
    const places = String(high).length;
    const answer = parts === 1 ? places : Math.max(places, String(left).length);
    const need = 100 * String(last).length + 10 * places + answer;
    if (need > width) {
      widest = { dividend: last, divisor: d };
      width = need;
    }
  };
  for (let d = divisor.min; d <= divisor.max; d++) {
    if (!divisorOnes.includes(d % 10)) continue;
    for (let left = 0; left < d; left++) {
      if (!remainder.allows({ left, parts }, limits.remainder) || !remainderSize.allows({ first: left, last: d - left }, limits.remainderSize)) continue;
      const low = Math.max(quotient.min, Math.ceil((dividend.min - left) / d));
      const high = Math.min(quotient.max, Math.floor((dividend.max - left) / d));
      if (low > high) continue;
      if (limits.estimate === "any" && limits.quotientZero === "any") {
        add(d, left, low, high);
        continue;
      }
      const last = limits.estimate === "any" ? high : Math.min(9, high);
      for (let n = low; n <= last; n++) {
        if (!quotientZero.allows(String(n), limits.quotientZero)) continue;
        if (limits.estimate === "any" || estimates.allows(estimate(d * n + left, d, n), limits.estimate)) add(d, left, n, n);
      }
    }
  }
  const print = ({ dividend, divisor }: { dividend: number; divisor: number }) => rowsOf({ dividend, divisor, form: "bracket", parts });
  return { count, easiest: print(easiest), hardest: print(hardest), widest: print(widest) };
}

const only = (divisor: number, min: number, max: number) => ({ ...wide, divisor: r(divisor, divisor), dividend: r(min, max) });
const witnesses = [
  ["dividend", { dividend: r(120, 120) }, "24)120 R", "24)121 R"],
  ["divisor", { divisor: r(24, 24) }, "24)120 R", "25)120 R"],
  ["quotient", { quotient: r(5, 5) }, "24)120 R", "24)119 R"],
  ["divisorOnes", { divisorOnes: [4] }, "24)120 R", "25)120 R"],
  ["remainder", { remainder: "some" }, "24)121 R", "24)120 R"],
  ["remainderSize", { remainderSize: "near-divisor" }, "24)119 R", "24)121 R"],
  ["quotientZero", { quotientZero: "ends-in-zero" }, "24)240 R", "24)264 R"],
  ["estimate", { estimate: "one-high" }, "24)120 R", "24)96 R"],
] as const;
const printedExample = { dividend: 151, divisor: 76, form: "bracket", parts: 2 } as const;

export const divTwoDigitRegistration: ShapeRegistration = {
  id: "div.two-digit-bracket",
  working: "division",
  limits: {
    dividend: oftenWide(rangeLimit(10, 999), wide.dividend),
    divisor: oftenWide(rangeLimit(10, 99), wide.divisor),
    quotient: oftenWide(rangeLimit(1, 99), wide.quotient),
    divisorOnes: oftenWide(setLimit(0, 9), wide.divisorOnes),
    remainder, remainderSize, quotientZero: oftenWide(quotientZero, "any"), estimate: oftenWide(estimates, "any"),
  },
  read,
  space: {
    count: (l) => measure(l).count,
    easiest: (l) => measure(l).easiest,
    hardest: (l) => measure(l).hardest,
    widest: (l) => measure(l).widest,
  },
  cases: [
    { name: "a full bracket", limits: wide },
    { name: "no remainder box", limits: { ...wide, remainder: "none" } },
    { name: "small nonzero remainders", limits: { ...wide, remainder: "some", remainderSize: "small" } },
    { name: "remainders close to the divisor", limits: { ...wide, remainderSize: "near-divisor" } },
    { name: "rounding gives a quotient digit that is too small", limits: { ...only(76, 150, 180), estimate: "one-low" } },
    { name: "rounding a divisor that ends in five", limits: { ...only(25, 100, 175), estimate: "exact" } },
    { name: "quotient with a zero", limits: { ...only(72, 719, 722), quotientZero: "contains-zero" } },
  ],
  smallSpaces: [
    { name: "crossing a multiple", limits: only(24, 119, 121), questions: ["24)119 R", "24)120 R", "24)121 R"].map(q) },
    { name: "exact division", limits: { ...only(24, 119, 121), remainder: "none" }, questions: [q("24)120")] },
    { name: "rounded divisor overestimates by one", limits: { ...only(24, 119, 121), estimate: "one-high" }, questions: [q("24)119 R"), q("24)120 R"), q("24)121 R")] },
  ],
  witnesses: [
    ...witnesses.map(([limit, fields, inside, outside]) => ({ limit, limits: { ...wide, ...fields }, inside: q(inside), outside: q(outside) })),
    { limit: "dividend", limits: only(50, 60, 109), inside: q("50)99 R"), outside: q("50)59 R") },
  ],
  harder: [{ name: "a larger dividend", easier: q("24)120 R"), harder: q("24)245 R") }],
  examples: [{
    name: "a two-digit remainder",
    rows: rowsOf(printedExample),
    answer: answerOf(printedExample, 1, 75),
    steps: withEnd(printedExample,
      "1 is less than 76, use 15",
      "15 is less than 76, use 151",
      "76 × 1 = 76, 76 × 2 = 152 is too much, write 1 | q1@0 p7@1#1 p6@0#1",
      "151 - 76 = 75 | r7@1#2 r5@0#2",
    ),
  }],
  refusedLimits: [
    { name: "one-digit divisor", raw: { ...wide, divisor: r(9, 10) }, problem: "divisor must be from 10 to 99" },
    { name: "an estimate for a multi-digit quotient", raw: { ...wide, quotient: r(10, 50), estimate: "exact" }, problem: "no question meets these limits" },
  ],
  refusedRows: [
    { name: "division in a line", rows: ["120÷24=□R□"] },
    { name: "one-digit divisor", rows: q("9)120 R") },
    { name: "a nonzero remainder with no box", rows: q("24)121") },
    { name: "zero quotient", rows: q("24)23 R") },
  ],
};
