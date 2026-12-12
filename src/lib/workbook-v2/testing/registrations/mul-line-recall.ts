import { line, expressionIn, said } from "../fraction-facts";
import { rangeLimit, wholeAnswer, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";

const r = (min: number, max: number) => ({ min, max });
const wide = { a: r(10, 999), b: r(2, 9), onesRowCarries: r(0, 2) };
const rowsOf = (a: number, b: number) => line(`${a}×${b}`);

const carryCount = (a: number, b: number) => [10, 100].filter(scale => scale <= a && (a % scale) * b >= scale).length;
const difficultyOf = (a: number, b: number) => String(a).length * 100 + carryCount(a, b) * 10;
const widthOf = (a: number, product: number) => String(product).length * 10 + String(a).length + 1;

function read(rows: Rows) {
  const match = /^([1-9]\d{1,2}) *× *([2-9])$/.exec(expressionIn(rows) ?? "");
  if (!match) return null;
  const a = Number(match[1]), b = Number(match[2]);
  const product = [...match[1]].reduce((sum, digit) => sum * 10 + Number(digit) * b, 0);
  const onesRowCarries = carryCount(a, b);
  const leading = Number(match[1].replace(/0+$/, ""));
  const scale = a / leading;
  const lines = scale === 1 ? [`${a} × ${b} = ${product}`] : [
    `${a} × ${b} = ${leading} × ${b} × ${scale}`,
    `${leading} × ${b} × ${scale} = ${leading * b} × ${scale}`,
    `${leading * b} × ${scale} = ${product}`,
  ];
  return { answer: wholeAnswer(String(product)), features: { a, b, onesRowCarries },
    widths: { characters: widthOf(a, product) }, steps: [...lines, String(product)].map(said) };
}

function measure(limits: Limits) {
  const { a, b, onesRowCarries } = limits as typeof wide;
  let count = 0, low = Infinity, high = -Infinity, width = -Infinity;
  let easiest: Rows = [], hardest: Rows = [], widest: Rows = [];
  for (let n = a.min; n <= a.max; n++) for (let digit = b.min; digit <= b.max; digit++) {
    const carries = carryCount(n, digit);
    if (carries < onesRowCarries.min || carries > onesRowCarries.max) continue;
    count++;
    const score = difficultyOf(n, digit), size = widthOf(n, n * digit);
    if (score < low) { low = score; easiest = rowsOf(n, digit); }
    if (score > high) { high = score; hardest = rowsOf(n, digit); }
    if (size > width) { width = size; widest = rowsOf(n, digit); }
  }
  return { count, easiest, hardest, widest };
}

const spaces = new WeakMap<Limits, ReturnType<typeof measure>>();
function space(limits: Limits) {
  const known = spaces.get(limits);
  if (known) return known;
  const found = measure(limits);
  spaces.set(limits, found);
  return found;
}

export const mulLineRecallRegistration: ShapeRegistration = {
  id: "mul.line-recall", working: "fractions", read,
  space: { count: l => space(l).count, easiest: l => space(l).easiest, hardest: l => space(l).hardest, widest: l => space(l).widest },
  limits: { a: rangeLimit(10, 999), b: rangeLimit(2, 9), onesRowCarries: rangeLimit(0, 2) },
  cases: [
    { name: "all recall", limits: wide },
    { name: "three digits and two carries", limits: { ...wide, a: r(100, 999), onesRowCarries: r(2, 2) } },
    { name: "mental multiplication with a carry", limits: { ...wide, a: r(12, 99), onesRowCarries: r(1, 1) } },
  ],
  smallSpaces: [
    { name: "the same factor, one carry", limits: { ...wide, a: r(12, 14), b: r(3, 3), onesRowCarries: r(1, 1) }, questions: [rowsOf(14, 3)] },
  ],
  witnesses: [
    { limit: "a", limits: { ...wide, a: r(12, 16) }, inside: rowsOf(14, 3), outside: rowsOf(18, 3) },
    { limit: "b", limits: { ...wide, b: r(2, 4) }, inside: rowsOf(14, 3), outside: rowsOf(14, 5) },
    { limit: "onesRowCarries", limits: { ...wide, onesRowCarries: r(1, 1) }, inside: rowsOf(14, 3), outside: rowsOf(12, 3) },
  ],
  harder: [{ name: "carry the ones", easier: rowsOf(12, 3), harder: rowsOf(14, 3) }],
  examples: [{ name: "one carry", rows: rowsOf(28, 4), answer: wholeAnswer("112"), steps: ["28 × 4 = 112", "112"].map(said) }],
  refusedLimits: [{ name: "the factors never carry", raw: { ...wide, a: r(10, 11), onesRowCarries: r(1, 1) }, problem: "no question meets these limits" }],
  refusedRows: [{ name: "a four-digit multiplicand", rows: rowsOf(1280, 4) }, { name: "a whole-tens multiplier", rows: rowsOf(28, 40) }],
};
