import { expressionIn, isLowest, line as printedLine } from "../fraction-facts";
import { choiceLimit, hasFeatures, rangeLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import { fracAddRegistration } from "./frac-add";

const range = (min: number, max: number) => ({ min, max });
const profiles = ["proper-and-two-mixed", "mixed-and-whole"] as const;
const wide = { bottom: range(2, 20), whole: range(1, 9), profile: "any" };
const tight = { bottom: range(2, 3), whole: range(1, 1), profile: "proper-and-two-mixed" };
const printed = (expression: string): Rows => printedLine(expression.replaceAll("/", "⁄"));
const key = (rows: Rows) => expressionIn(rows)?.replaceAll("⁄", "/").trim().replace(/ *\+ */g, " + ") ?? "";
const from = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const denominators = from(2, 20);
const tops = (bottom: number) => from(1, bottom - 1).filter(top => isLowest(top, bottom));
const proper = denominators.flatMap(d => denominators.filter(e => e !== d).flatMap(e =>
  tops(d).flatMap(n => tops(e).map(m => [d, e, n, m] as const))));
const terms = denominators.flatMap(d => tops(d).map(n => [d, n] as const));
const count = 256;
const wholeValues = 9;

type Entry = { text: string; bottom: readonly number[]; whole: readonly number[] };

function fractionSum(index: number, mixed: number): Entry {
  const choices = wholeValues ** mixed;
  const [d, e, n, m] = proper[Math.floor(index / choices)];
  const left = mixed ? Math.floor(index % choices / (mixed === 2 ? wholeValues : 1)) + 1 : 0;
  const right = mixed === 2 ? index % wholeValues + 1 : 0;
  const show = (w: number, top: number, bottom: number) => `${w ? `${w} ` : ""}${top}/${bottom}`;
  return {
    text: `${show(left, n, d)} + ${show(right, m, e)}`,
    bottom: [d, e],
    whole: [left, right].filter(Boolean),
  };
}

function wholePlusMixed(index: number): Entry {
  const wholePairs = wholeValues ** 2;
  const [d, n] = terms[Math.floor(index / wholePairs)];
  const left = Math.floor(index % wholePairs / wholeValues) + 1;
  const right = index % wholeValues + 1;
  return { text: `${left} + ${right} ${n}/${d}`, bottom: [d], whole: [left, right] };
}

function catalog() {
  return profiles.flatMap(profile => Array.from({ length: count }, (_, row) => {
    const pick = (size: number) => Math.floor(row * size / count);
    const entries = profile === "proper-and-two-mixed"
      ? [fractionSum(pick(proper.length), 0), fractionSum(pick(proper.length * wholeValues ** 2), 2)]
      : [fractionSum(pick(proper.length * wholeValues), 1), wholePlusMixed(pick(terms.length * wholeValues ** 2))];
    return {
      keys: entries.map(entry => entry.text),
      rows: entries.map(entry => printed(entry.text)),
      features: { bottom: entries.flatMap(entry => entry.bottom), whole: entries.flatMap(entry => entry.whole), profile },
    };
  }));
}

const pairs = catalog();
const featuresOf = new Map(pairs.flatMap(pair => pair.keys.map(text => [text, pair.features] as const)));
const listed = pairs.flatMap(pair => pair.rows);
const properFirst = printed("1/2 + 1/3"), bothMixed = printed("1 1/2 + 1 1/3");
const mixedFirst = printed("1 1/2 + 1/3"), wholeFirst = printed("1 + 1 1/2");

function read(rows: Rows) {
  const features = featuresOf.get(key(rows));
  const parsed = features && fracAddRegistration.read(rows);
  return parsed && features ? { ...parsed, features } : null;
}

function allWithin(min: number, max: number): LimitRule {
  const rule = rangeLimit(min, max);
  return { ...rule, allows: (feature, bound) => Array.isArray(feature) && feature.every(value => rule.allows(value, bound)) };
}

const known = new WeakMap<Limits, ReadonlyMap<string, Rows>>();
function successors(limits: Limits) {
  const old = known.get(limits);
  if (old) return old;
  const rows = pairs.filter(pair => hasFeatures(fracAddMixedAdditionPairsRegistration, pair.features, limits))
    .flatMap(pair => pair.rows);
  const mapped = new Map(rows.slice(0, -1).map((item, i) => [key(item), rows[i + 1]]));
  known.set(limits, mapped);
  return mapped;
}

function example(rows: Rows) {
  const parsed = read(rows);
  if (!parsed) throw new Error("The example is outside the mixed addition review");
  return { rows, answer: parsed.answer, steps: parsed.steps };
}

function outside(test: (features: (typeof pairs)[number]["features"]) => boolean): Rows {
  const found = pairs.find(pair => test(pair.features));
  if (!found) throw new Error("The mixed addition review has no witness");
  return found.rows[0];
}

export const fracAddMixedAdditionPairsRegistration: ShapeRegistration = {
  id: "frac.add-mixed-addition-pairs", working: "fractions", read,
  limits: {
    bottom: allWithin(2, 20), whole: allWithin(1, 9), profile: choiceLimit(profiles, "any"),
  },
  ordered: {
    asked: () => true,
    next: (rows, limits) => successors(limits).get(key(rows)) ?? null,
    lengths: count => [1, 2, 4, 8].filter(length => length <= count),
  },
  space: listed,
  cases: [
    { name: "both mixed addition forms", limits: wide },
    { name: "proper and two mixed numbers", limits: tight },
    { name: "mixed sums and a whole addend", limits: { ...tight, profile: "mixed-and-whole" } },
  ],
  smallSpaces: [
    { name: "proper and mixed pair on two denominators", limits: tight, questions: [properFirst, bothMixed] },
    { name: "pair with a whole addend on two denominators", limits: { ...tight, profile: "mixed-and-whole" },
      questions: [mixedFirst, wholeFirst] },
  ],
  witnesses: [
    { limit: "bottom", limits: { ...wide, bottom: range(2, 3) }, inside: properFirst,
      outside: outside(features => features.bottom.some(value => value > 3)) },
    { limit: "whole", limits: { ...wide, whole: range(1, 1) }, inside: wholeFirst,
      outside: outside(features => features.whole.some(value => value > 1)) },
    { limit: "profile", limits: { ...wide, profile: "proper-and-two-mixed" }, inside: bothMixed, outside: wholeFirst },
  ],
  harder: [{ name: "include both whole parts", easier: properFirst, harder: bothMixed }],
  examples: [
    { name: "two mixed addends", ...example(bothMixed) },
    { name: "whole then mixed", ...example(wholeFirst) },
  ],
  refusedLimits: [{
    name: "the proper-fraction pair needs two different denominators", raw: { ...tight, bottom: range(2, 2) }, problem: "no question meets these limits",
  }],
  refusedRows: [
    { name: "two whole addends", rows: printed("2 + 3") },
    { name: "whole number after a mixed number", rows: printed("2 1/2 + 3") },
    { name: "like denominators", rows: printed("1/3 + 2/3") },
  ],
};
