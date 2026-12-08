// Column multiplication with a two-digit multiplier. A partial product counts its outgoing carries,
// including a carry that supplies the leading digit. Adding the aligned products has its own carry count.
import type { Step } from "../contract";
import { pick } from "../hash";
import { isExactly, readLimitFields, readLimitsThat, wholeFields, wholeNumber, within, type Range, type Shape } from "./shape";

const RANGES = {
  a: { min: 10, max: 999 }, b: { min: 10, max: 99 }, product: { min: 100, max: 98_901 },
  onesRowCarries: { min: 0, max: 3 }, tensRowCarries: { min: 0, max: 3 }, addingRowsCarries: { min: 0, max: 3 },
  digit: { min: 1, max: 9 },
};
const ONLY = ["never", "allowed", "only"] as const;
type Only = (typeof ONLY)[number];
const MODES = { topEndsInZero: ONLY, bottomEndsInZero: ONLY, middleDigitZero: ONLY };
type Limits = Record<keyof typeof RANGES, Range> & Record<keyof typeof MODES, Only>;
interface Question { a: number; b: number }

function partialCarries(multiplicand: number, digit: number) {
  let carries = 0, carry = 0;
  for (let rest = multiplicand; rest > 0; rest = Math.floor(rest / 10)) {
    carry = Math.floor(((rest % 10) * digit + carry) / 10);
    if (carry > 0) carries++;
  }
  return carries;
}

function additionCarries(a: number, b: number) {
  let carries = 0, carry = 0;
  for (let left = a, right = b; left > 0 || right > 0; left = Math.floor(left / 10), right = Math.floor(right / 10)) {
    carry = left % 10 + right % 10 + carry >= 10 ? 1 : 0;
    carries += carry;
  }
  return carries;
}

function leastNonzeroDigit(value: number) {
  let least = 9;
  for (let rest = value; rest > 0; rest = Math.floor(rest / 10)) {
    const digit = rest % 10;
    if (digit > 0) least = Math.min(least, digit);
  }
  return least;
}

function facts(a: number, b: number) {
  const ones = b % 10;
  const tens = Math.floor(b / 10);
  return {
    product: a * b,
    onesRowCarries: partialCarries(a, ones),
    tensRowCarries: partialCarries(a, tens),
    addingRowsCarries: additionCarries(a * ones, a * tens * 10),
    digit: Math.min(leastNonzeroDigit(a), leastNonzeroDigit(b)),
    topEndsInZero: a % 10 === 0,
    bottomEndsInZero: ones === 0,
    middleDigitZero: Math.floor(a / 10) % 10 === 0,
  };
}
type Facts = ReturnType<typeof facts>;

const allows = (mode: Only, value: boolean) => mode === "allowed" || (mode === "only") === value;
const fits = (f: Facts, l: Limits) =>
  within(f.product, l.product) && within(f.onesRowCarries, l.onesRowCarries) &&
  within(f.tensRowCarries, l.tensRowCarries) && within(f.addingRowsCarries, l.addingRowsCarries) &&
  within(f.digit, l.digit) && allows(l.topEndsInZero, f.topEndsInZero) &&
  allows(l.bottomEndsInZero, f.bottomEndsInZero) && allows(l.middleDigitZero, f.middleDigitZero);

const score = (a: number, b: number, f: Facts) =>
  (a >= 100 ? 100_000 : 0) + (f.onesRowCarries + f.tensRowCarries + f.addingRowsCarries) * 1000 +
  String(f.product).length * 100 + b;

const answer = ({ a, b }: Question) => wholeNumber(a * b);
const item = (question: Question) => ({ question, answer: answer(question) });
const unpack = (packed: number): Question => ({ a: Math.floor(packed / 100), b: packed % 100 });

function buildPool(limits: Limits) {
  const pairs: number[] = [];
  let easiest = Infinity, hardest = -Infinity;
  let largestProduct = 0;
  let widest = 0;
  for (let a = limits.a.min; a <= limits.a.max; a++) for (let b = limits.b.min; b <= limits.b.max; b++) {
    const f = facts(a, b);
    if (!fits(f, limits)) continue;
    const packed = a * 100 + b;
    pairs.push(packed);
    const difficulty = score(a, b, f);
    easiest = Math.min(easiest, difficulty);
    hardest = Math.max(hardest, difficulty);
    if (f.product > largestProduct) { largestProduct = f.product; widest = packed; }
  }
  return { count: pairs.length, easiest, hardest, widest, at: (index: number) => item(unpack(pairs[index])) };
}

const pools = new WeakMap<Limits, ReturnType<typeof buildPool>>();
function pool(limits: Limits) {
  const existing = pools.get(limits);
  if (existing) return existing;
  const made = buildPool(limits);
  pools.set(limits, made);
  return made;
}

export const mulColumnTwoDigit = {
  id: "mul.column-two-digit",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, RANGES, MODES), limits => pool(limits).count),
  generate(limits, seed) {
    const space = pool(limits);
    return space.at(pick(seed, space.count));
  },
  count: limits => pool(limits).count,
  space: pool,
  contains(given, limits) {
    const found = wholeFields(given, ["a", "b"]);
    return found !== null && isExactly(given, found) &&
      within(found.a, limits.a) && within(found.b, limits.b) && fits(facts(found.a, found.b), limits);
  },
  difficulty: ({ a, b }) => score(a, b, facts(a, b)),
  difficultyRange(limits) {
    const { easiest, hardest } = pool(limits);
    return { easiest, hardest };
  },
  worstCase: limits => item(unpack(pool(limits).widest)),
  answer,
  solveAgain(rows) {
    const [top, low] = rows;
    if (rows.length !== 2 || !/^[1-9]\d{1,2}$/.test(top) || !/^×[1-9]\d$/.test(low)) return null;
    const a = Number(top), b = Number(low.slice(1));
    let product = 0;
    for (let i = 0; i < b; i++) product += a;
    return { question: { a, b }, answer: wholeNumber(product) };
  },
  steps({ a, b }) {
    const ones = b % 10, tens = b - ones;
    const low = a * ones, high = a * tens;
    const product = String(low + high);
    const written: Step["marks"] = [...product].reverse().map((digit, place) => ({ mark: "write", place, digit }));
    return [
      { text: `${a} × ${ones} = ${low}`, marks: [] },
      { text: `${a} × ${tens} = ${high}`, marks: [] },
      { text: `${low} + ${high} = ${product}`, marks: written },
      { text: product, marks: [] },
    ];
  },
  face: ({ a, b }) => ({ kind: "column", top: String(a), sign: "×", bottom: String(b) }),
} satisfies Shape<Limits, Question>;
