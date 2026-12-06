import { oftenWide, onlyLimit, rangeLimit, step, wholeAnswer, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import type { Range } from "../../shapes/shape";

const range = (min: number, max: number) => ({ min, max });
const bounded = (min: number, max: number) => oftenWide(rangeLimit(min, max), range(min, max));
const WIDE = {
  a: range(10, 999), b: range(2, 90), product: range(20, 89910), onesRowCarries: range(0, 2),
  endsInZeroA: "allowed", endsInZeroB: "allowed", zeroInsideProduct: "allowed",
};
const rules = {
  a: bounded(10, 999), b: bounded(2, 90), product: bounded(20, 89910), onesRowCarries: bounded(0, 2),
  endsInZeroA: onlyLimit(), endsInZeroB: onlyLimit(), zeroInsideProduct: onlyLimit(),
};
const line = (a: number, b: number): Rows => [`${a} × ${b}=□`];
const noCarries = { ...WIDE, onesRowCarries: range(0, 0) };

interface Facts { a: number; b: number; product: number; endsInZeroA: boolean; endsInZeroB: boolean; zeroInsideProduct: boolean; onesRowCarries: number }

function printedFacts(a: number, b: number): Facts {
  const n = String(a).length;
  const product = a * b, text = String(product);
  const digit = b < 10 ? b : b / 10;
  let onesRowCarries = 0;
  for (let place = 1; place < n; place++) {
    const scale = 10 ** place;
    if ((a % scale) * digit >= scale) onesRowCarries++;
  }
  return { a, b, product, onesRowCarries, endsInZeroA: String(a).endsWith("0"),
    endsInZeroB: String(b).endsWith("0"), zeroInsideProduct: text.slice(1, -1).includes("0") };
}
const size = ({ a, b, product }: Facts) => String(product).length * 10 + String(a).length + String(b).length;
const rank = ({ a, b, onesRowCarries }: Facts) => String(a).length * 100 + (b >= 10 ? 40 : 0) + onesRowCarries * 10;

function read(rows: Rows) {
  const parts = rows.length === 1 && /^([1-9]\d{1,2}) *× *([2-9]|[1-9]0) *=□$/.exec(rows[0]);
  if (!parts) return null;
  const [a, b] = [Number(parts[1]), Number(parts[2])];
  const facts = printedFacts(a, b);
  const first = parts[1].replace(/0+$/, ""), second = parts[2].replace(/0+$/, "");
  const zeros = parts[1].length + parts[2].length - first.length - second.length;
  const result = String(facts.product);
  const printed = `${a} × ${b}`;
  const base = Number(first) * Number(second);
  const scale = `1${"0".repeat(zeros)}`;
  const lines = zeros === 0 ? [`${printed} = ${result}`] : [
    `${printed} = ${first} × ${second} × ${scale}`,
    `${first} × ${second} × ${scale} = ${base} × ${scale}`,
    `${base} × ${scale} = ${result}`,
  ];
  return { answer: wholeAnswer(result), features: { ...facts }, widths: { characters: size(facts) },
    steps: [...lines, result].map(text => step(text)) };
}

const cache = new WeakMap<Limits, ReturnType<typeof calculate>>();
const factors = [...Array.from({ length: 8 }, (_, i) => i + 2), ...Array.from({ length: 9 }, (_, i) => (i + 1) * 10)];
function calculate(limits: Limits) {
  const aRange = limits.a as Range;
  let count = 0, low = Infinity, high = -Infinity, maxWidth = -1;
  let easiest: Rows = [], hardest: Rows = [], widest: Rows = [];
  for (const b of factors) for (let a = aRange.min; a <= aRange.max; a++) {
    const facts = printedFacts(a, b);
    if (!Object.entries(rules).every(([name, rule]) => rule.allows(facts[name as keyof Facts], limits[name]))) continue;
    count++;
    const hardness = rank(facts);
    if (hardness < low) { low = hardness; easiest = line(a, b); }
    if (hardness > high) { high = hardness; hardest = line(a, b); }
    const width = size(facts);
    if (width > maxWidth) { maxWidth = width; widest = line(a, b); }
  }
  return { count, easiest, hardest, widest };
}

function space(limits: Limits) {
  const found = cache.get(limits);
  if (found) return found;
  const result = calculate(limits);
  cache.set(limits, result);
  return result;
}

export const mulLineRegistration: ShapeRegistration = {
  id: "mul.line", working: "fractions", limits: rules, read,
  space: {
    count: limits => space(limits).count, easiest: limits => space(limits).easiest,
    hardest: limits => space(limits).hardest, widest: limits => space(limits).widest,
  },
  cases: [
    { name: "one digit and whole tens", limits: WIDE },
    { name: "whole tens with an interior zero", limits: { ...WIDE, endsInZeroB: "only", zeroInsideProduct: "only" } },
  ],
  smallSpaces: [
    { name: "a single multiplicand", limits: { ...WIDE, a: range(20, 20), b: range(7, 10) },
      questions: [line(20, 7), line(20, 8), line(20, 9), line(20, 10)] },
  ],
  witnesses: [
    { limit: "a", limits: { ...WIDE, a: range(10, 30) }, inside: line(20, 3), outside: line(31, 3) },
    { limit: "b", limits: { ...WIDE, b: range(2, 8) }, inside: line(20, 8), outside: line(20, 9) },
    { limit: "product", limits: { ...WIDE, product: range(100, 110) }, inside: line(27, 4), outside: line(28, 4) },
    { limit: "onesRowCarries", limits: noCarries, inside: line(31, 4), outside: line(99, 9) },
    { limit: "onesRowCarries", limits: noCarries, inside: line(200, 5), outside: line(99, 9) },
    { limit: "onesRowCarries", limits: noCarries, inside: line(300, 40), outside: line(99, 9) },
    { limit: "onesRowCarries", limits: { ...WIDE, onesRowCarries: range(1, 1) }, inside: line(99, 9), outside: line(999, 9) },
    { limit: "onesRowCarries", limits: { ...WIDE, b: range(20, 90), endsInZeroB: "only", onesRowCarries: range(0, 0) }, inside: line(344, 20), outside: line(345, 20) },
    { limit: "endsInZeroA", limits: { ...WIDE, endsInZeroA: "only" }, inside: line(40, 7), outside: line(41, 7) },
    { limit: "endsInZeroB", limits: { ...WIDE, endsInZeroB: "never" }, inside: line(40, 7), outside: line(40, 70) },
    { limit: "zeroInsideProduct", limits: { ...WIDE, zeroInsideProduct: "only" }, inside: line(34, 3), outside: line(30, 3) },
  ],
  harder: [
    { name: "carries", easier: line(11, 3), harder: line(48, 4) },
    { name: "more digits", easier: line(99, 3), harder: line(111, 3) },
  ],
  examples: [
    { name: "restore both trailing zeros", rows: line(40, 50), answer: wholeAnswer("2000"),
      steps: ["40 × 50 = 4 × 5 × 100", "4 × 5 × 100 = 20 × 100", "20 × 100 = 2000", "2000"].map(text => step(text)) },
  ],
  refusedLimits: [
    { name: "a two-digit factor with ones", raw: { ...WIDE, b: range(11, 19) }, problem: "no question meets these limits" },
  ],
  refusedRows: [
    { name: "a two-digit factor with ones", rows: line(300, 23) },
    { name: "a four-digit multiplicand", rows: line(4000, 4) },
    { name: "no answer space", rows: ["34 × 3=102"] },
  ],
};
