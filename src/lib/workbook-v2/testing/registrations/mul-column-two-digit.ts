import { hasFeatures, oftenWide, onlyLimit, rangeLimit, step, wholeAnswer, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max: number) => ({ min, max });
const WIDE = {
  a: range(10, 999), b: range(10, 99), product: range(100, 98_901),
  onesRowCarries: range(0, 3), tensRowCarries: range(0, 3), addingRowsCarries: range(0, 3), digit: range(1, 9),
  topEndsInZero: "allowed", bottomEndsInZero: "allowed", middleDigitZero: "allowed",
};
const spanning = (bounds: ReturnType<typeof range>) => oftenWide(rangeLimit(bounds.min, bounds.max), bounds);
const flag = () => oftenWide(onlyLimit(), "allowed");
const rules = {
  a: spanning(WIDE.a), b: spanning(WIDE.b), product: spanning(WIDE.product), digit: spanning(WIDE.digit),
  onesRowCarries: spanning(WIDE.onesRowCarries), tensRowCarries: spanning(WIDE.tensRowCarries),
  addingRowsCarries: spanning(WIDE.addingRowsCarries),
  topEndsInZero: flag(), bottomEndsInZero: flag(), middleDigitZero: flag(),
};
const writes = (value: string) => [...value].reverse().map((digit, i) => `w${digit}@${i}`).join(" ");
const rowsOf = (a: number, b: number): Rows => [String(a), `×${b}`];

function partial(a: number, digit: number) {
  let carries = 0;
  for (const place of [10, 100, 1000]) {
    if (place / 10 <= a && (a % place) * digit >= place) carries++;
  }
  return carries;
}

function reference(a: number, b: number) {
  const [tens, ones] = String(b).split("").map(Number);
  const low = a * ones, high = (a * tens) * 10;
  // A carry arises at a place when the two numbers below it add up to at least that place.
  const carryPlaces = [10, 100, 1000, 10_000].filter(place => low % place + high % place >= place);
  const top = String(a), bottom = String(b);
  return {
    a, b, product: low + high,
    onesRowCarries: partial(a, ones), tensRowCarries: partial(a, tens), addingRowsCarries: carryPlaces.length,
    digit: Number([...top, ...bottom].filter(digit => digit !== "0").sort()[0]),
    topEndsInZero: top.endsWith("0"), bottomEndsInZero: bottom.endsWith("0"), middleDigitZero: top.length === 3 && top[1] === "0",
  };
}

function read(rows: Rows) {
  const terms = /^([1-9]\d{1,2})\n×([1-9]\d)$/.exec(rows.join("\n"));
  if (!terms) return null;
  const [a, b] = terms.slice(1).map(Number);
  const features = reference(a, b);
  const value = String(features.product);
  const first = Number(terms[2][1]);
  const next = Number(terms[2][0]) * 10;
  const low = a * first, high = features.product - low;
  return {
    features, answer: wholeAnswer(value), widths: { product: features.product },
    steps: [step(`${a} × ${first} = ${low}`), step(`${a} × ${next} = ${high}`), step(`${low} + ${high} = ${value}`, writes(value)), step(value)],
  };
}

type Entry = ReturnType<typeof reference>;
let table: Entry[][] | undefined;
const scores = new WeakMap<Limits, ReturnType<typeof measure>>();
function measure(limits: Limits) {
  table ??= Array.from({ length: 990 }, (_, i) => Array.from({ length: 90 }, (_, j) => reference(i + 10, j + 10)));
  const a = limits.a as typeof WIDE.a;
  const b = limits.b as typeof WIDE.b;
  let count = 0;
  let easiest: Rows = [], hardest: Rows = [], widest: Rows = [];
  let least = Infinity, most = -1, width = 0;
  for (let left = a.min; left <= a.max; left++) for (let right = b.min; right <= b.max; right++) {
    const entry = table[left - 10][right - 10];
    if (!hasFeatures(mulColumnTwoDigitRegistration, entry, limits)) continue;
    count++;
    const digits = left < 100 ? 0 : 1;
    const carries = entry.onesRowCarries + entry.tensRowCarries + entry.addingRowsCarries;
    const difficulty = Number(`${digits}${String(carries).padStart(2, "0")}${Math.floor(Math.log10(entry.product)) + 1}${right}`);
    if (difficulty < least) { least = difficulty; easiest = rowsOf(left, right); }
    if (difficulty > most) { most = difficulty; hardest = rowsOf(left, right); }
    if (entry.product > width) { width = entry.product; widest = rowsOf(left, right); }
  }
  return { count, easiest, hardest, widest };
}
function space(limits: Limits) {
  const found = scores.get(limits);
  if (found) return found;
  const measured = measure(limits);
  scores.set(limits, measured);
  return measured;
}

const small = { ...WIDE, a: range(40, 41), b: range(10, 10) };
export const mulColumnTwoDigitRegistration: ShapeRegistration = {
  id: "mul.column-two-digit", working: "columns", limits: rules, read,
  space: {
    count: limits => space(limits).count, easiest: limits => space(limits).easiest,
    hardest: limits => space(limits).hardest, widest: limits => space(limits).widest,
  },
  cases: [
    { name: "two digits in both operands", limits: { ...WIDE, a: range(10, 99) } },
    { name: "three-digit multiplicand with partial carries", limits: { ...WIDE, a: range(100, 999), onesRowCarries: range(1, 3) } },
  ],
  smallSpaces: [{ name: "a multiplier with no ones", limits: small, questions: [rowsOf(40, 10), rowsOf(41, 10)] }],
  witnesses: [
    { limit: "a", limits: { ...WIDE, a: range(30, 60) }, inside: rowsOf(47, 86), outside: rowsOf(62, 86) },
    { limit: "b", limits: { ...WIDE, b: range(80, 90) }, inside: rowsOf(47, 86), outside: rowsOf(47, 76) },
    { limit: "product", limits: { ...WIDE, product: range(4000, 5000) }, inside: rowsOf(47, 86), outside: rowsOf(47, 26) },
    { limit: "onesRowCarries", limits: { ...WIDE, onesRowCarries: range(2, 2) }, inside: rowsOf(47, 86), outside: rowsOf(47, 80) },
    { limit: "tensRowCarries", limits: { ...WIDE, tensRowCarries: range(2, 2) }, inside: rowsOf(47, 86), outside: rowsOf(47, 16) },
    { limit: "addingRowsCarries", limits: { ...WIDE, addingRowsCarries: range(2, 2) }, inside: rowsOf(47, 86), outside: rowsOf(47, 80) },
    { limit: "topEndsInZero", limits: { ...WIDE, topEndsInZero: "only" }, inside: rowsOf(40, 86), outside: rowsOf(47, 86) },
    { limit: "bottomEndsInZero", limits: { ...WIDE, bottomEndsInZero: "only" }, inside: rowsOf(47, 80), outside: rowsOf(47, 86) },
    { limit: "middleDigitZero", limits: { ...WIDE, middleDigitZero: "only" }, inside: rowsOf(302, 20), outside: rowsOf(312, 20) },
    { limit: "digit", limits: { ...WIDE, digit: range(4, 9) }, inside: rowsOf(47, 86), outside: rowsOf(37, 86) },
  ],
  harder: [{ name: "more carries in both partial products", easier: rowsOf(47, 10), harder: rowsOf(47, 86) }],
  examples: [
    { name: "both partial products and their sum", rows: rowsOf(47, 86), answer: wholeAnswer("4042"),
      steps: [step("47 × 6 = 282"), step("47 × 80 = 3760"), step("282 + 3760 = 4042", "w2@0 w4@1 w0@2 w4@3"), step("4042")] },
    { name: "zero ones in the multiplier", rows: rowsOf(302, 20), answer: wholeAnswer("6040"),
      steps: [step("302 × 0 = 0"), step("302 × 20 = 6040"), step("0 + 6040 = 6040", "w0@0 w4@1 w0@2 w6@3"), step("6040")] },
  ],
  refusedLimits: [{ name: "carries when multiplying by zero", raw: { ...WIDE, bottomEndsInZero: "only", onesRowCarries: range(1, 3) }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "one-digit multiplier", rows: rowsOf(47, 6) },
    { name: "four-digit multiplicand", rows: rowsOf(1000, 50) },
    { name: "a line of multiplication", rows: ["47×86=□"] },
  ],
};
