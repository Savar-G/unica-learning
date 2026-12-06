import fc from "fast-check";
import { expressionIn, isLowest, line as printedLine } from "../fraction-facts";
import { hasFeatures, rangeLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import { fracMulRegistration } from "./frac-mul";

const range = (min: number, max: number) => ({ min, max });
const wide = { bottom: range(2, 20), whole: range(1, 12) };
const tight = { bottom: range(2, 3), whole: range(1, 7) };
const printed = (expression: string): Rows => printedLine(expression.replaceAll("/", "⁄"));
const key = (rows: Rows) => expressionIn(rows)?.replaceAll("⁄", "/").trim().replace(/ *× */g, " × ") ?? "";

interface Factor { whole: number; top: number; bottom: number }
const integers = Array.from({ length: 12 }, (_, i) => i + 1);
const fractions: Factor[] = [];
for (let bottom = 2; bottom <= 20; bottom++) for (let top = 1; top < bottom; top++) {
  if (isLowest(top, bottom)) fractions.push({ top, bottom, whole: 0 });
}
const shorter = fractions.flatMap(fraction => integers.slice(0, 6).map(whole => ({ ...fraction, whole })));
const taller = fractions.flatMap(fraction => integers.slice(6).map(whole => ({ ...fraction, whole })));
const numerator = (factor: Factor) => factor.whole * factor.bottom + factor.top;
const crossCancels = (left: Factor, right: Factor) =>
  Number(!isLowest(numerator(left), right.bottom)) + Number(!isLowest(numerator(right), left.bottom));
const isWhole = (left: Factor, right: Factor) =>
  numerator(left) * numerator(right) % (left.bottom * right.bottom) === 0;
const text = (factor: Factor) => factor.top
  ? `${factor.whole ? `${factor.whole} ` : ""}${factor.top}/${factor.bottom}`
  : String(factor.whole);

function products(left: Factor[], right: Factor[], accept: (a: Factor, b: Factor) => boolean) {
  return left.flatMap(a => right.filter(b => accept(a, b)).map(b => [a, b] as const));
}

function catalog() {
  const tables = [
    products(fractions, fractions, (a, b) => crossCancels(a, b) >= 1),
    products(fractions, shorter, (a, b) => crossCancels(a, b) >= 1),
    products(shorter, shorter, (a, b) => crossCancels(a, b) === 2),
    products(taller, taller, (a, b) => isWhole(a, b)),
  ];
  return Array.from({ length: 256 }, (_, i) => {
    const pairs = tables.map(table => table[Math.floor(i * table.length / 256)]);
    const keys = pairs.map(([a, b]) => `${text(a)} × ${text(b)}`);
    return {
      keys,
      rows: keys.map(printed),
      features: {
        bottom: pairs.flat().filter(term => term.top > 0).map(term => term.bottom),
        whole: pairs.flat().filter(term => term.whole > 0).map(term => term.whole),
      },
    };
  });
}

const groups = catalog();
const featuresOf = new Map(groups.flatMap(group => group.keys.map(text => [text, group.features] as const)));
const listed = groups.flatMap(group => group.rows);
const [first, second, third, fourth] = ["1/2 × 2/3", "1/2 × 1 1/3", "1 1/2 × 1 1/3", "7 1/2 × 7 1/3"].map(printed);

function read(rows: Rows) {
  const features = featuresOf.get(key(rows));
  const parsed = features && fracMulRegistration.read(rows);
  return parsed && features ? { ...parsed, features } : null;
}
function allWithin(min: number, max: number, inside: readonly [number, number]): LimitRule {
  const rule = rangeLimit(min, max);
  const [first, last] = inside;
  // Sample varied intervals that contain a full practice group, along with unrestricted limits.
  const withPractice = fc.tuple(fc.integer({ min, max: first }), fc.integer({ min: last, max }))
    .map(([low, high]) => range(low, high));
  return {
    ...rule,
    values: fc.oneof({ weight: 16, arbitrary: withPractice }, { weight: 1, arbitrary: rule.values }),
    allows: (feature, bound) => Array.isArray(feature) && feature.every(value => rule.allows(value, bound)),
  };
}

const known = new WeakMap<Limits, ReadonlyMap<string, Rows>>();
function successors(limits: Limits) {
  const old = known.get(limits);
  if (old) return old;
  const rows = groups.filter(group => hasFeatures(fracMulMixedProductsLastRegistration, group.features, limits))
    .flatMap(group => group.rows);
  const mapped = new Map(rows.slice(0, -1).map((item, i) => [key(item), rows[i + 1]]));
  known.set(limits, mapped);
  return mapped;
}

function example(rows: Rows) {
  const parsed = read(rows);
  if (!parsed) throw new Error("The example is outside the multiplication review");
  return { rows, answer: parsed.answer, steps: parsed.steps };
}
function outside(limit: "bottom" | "whole", above: number): Rows {
  const found = groups.find(group => group.features[limit].some(value => value > above));
  if (!found) throw new Error("The review has no question beyond the limit");
  return found.rows[0];
}

export const fracMulMixedProductsLastRegistration: ShapeRegistration = {
  id: "frac.mul-mixed-products-last", working: "fractions", read,
  limits: { bottom: allWithin(2, 20, [2, 3]), whole: allWithin(1, 12, [1, 7]) },
  ordered: {
    asked: () => true,
    next: (rows, limits) => successors(limits).get(key(rows)) ?? null,
    lengths: count => [1, 2, 4, 8].filter(length => length <= count),
  },
  space: listed,
  cases: [
    { name: "fraction products through larger mixed-number products", limits: wide },
    { name: "one product of each form", limits: tight },
  ],
  smallSpaces: [{ name: "four places in the first range", limits: tight, questions: [first, second, third, fourth] }],
  witnesses: [
    { limit: "bottom", limits: { ...wide, bottom: range(2, 3) }, inside: first, outside: outside("bottom", 3) },
    { limit: "whole", limits: { ...wide, whole: range(1, 7) }, inside: second, outside: outside("whole", 7) },
  ],
  harder: [{ name: "multiply two larger mixed numbers", easier: first, harder: fourth }],
  examples: [
    { name: "cancel between fraction factors", ...example(first) },
    { name: "multiply two mixed numbers to make a whole", ...example(fourth) },
  ],
  refusedLimits: [{
    name: "two halves provide no cross-cancellation", raw: { ...wide, bottom: range(2, 2) }, problem: "no question meets these limits",
  }],
  refusedRows: [
    { name: "no cancellation with two fractions", rows: printed("1/2 × 1/3") },
    { name: "whole factor outside the review", rows: printed("1 1/2 × 3") },
    { name: "whole number in the wrong position", rows: printed("1/2 × 2") },
  ],
};
