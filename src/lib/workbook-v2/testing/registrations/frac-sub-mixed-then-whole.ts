import { expressionIn, isLowest, line as printedLine } from "../fraction-facts";
import { hasFeatures, rangeLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import { fracSubRegistration } from "./frac-sub";

const range = (min: number, max: number) => ({ min, max });
const wide = { bottom: range(2, 20), whole: range(1, 8) };
const tight = { bottom: range(2, 6), whole: range(1, 1) };
const printed = (text: string): Rows => printedLine(text.replaceAll("/", "⁄").replace(" - ", " − "));
const key = (rows: Rows) => expressionIn(rows)?.replaceAll("⁄", "/").replaceAll("−", "-").trim().replace(/ *- */g, " - ") ?? "";
const parts = Array.from({ length: 19 }, (_, index) => {
  const d = index + 2;
  return { d, tops: Array.from({ length: d - 1 }, (_, at) => at + 1).filter(n => isLowest(n, d)) };
});
const wholes = Array.from({ length: 8 }, (_, index) => index + 1);
const wholePairs = wholes.flatMap(a => wholes.slice(0, a).map(b => [a, b] as const));

function commonMultiple(a: number, b: number) {
  let common = a;
  while (common % b !== 0) common += a;
  return common;
}

type Entry = { text: string; bottom: number[]; whole: readonly number[] };
function operands() {
  const mixed: Entry[] = [], whole: Entry[] = [];
  for (const { d, tops } of parts) {
    for (const { d: e, tops: otherTops } of parts) {
      if (d === e) continue;
      const common = commonMultiple(d, e);
      for (const n of tops) for (const m of otherTops) {
        const difference = n * common / d - m * common / e;
        if (difference <= 0 || isLowest(difference, common)) continue;
        for (const pair of wholePairs) {
          const [a, b] = pair;
          mixed.push({ text: `${a} ${n}/${d} - ${b} ${m}/${e}`, bottom: [d, e], whole: pair });
        }
      }
    }
    for (const n of tops) for (const pair of wholePairs) {
      const [a, b] = pair;
      whole.push({ text: `${a} ${n}/${d} - ${b}`, bottom: [d], whole: pair });
    }
  }
  return { mixed, whole };
}

function catalog() {
  const { mixed, whole } = operands();
  return Array.from({ length: 720 }, (_, i) => {
    const a = mixed[Math.floor(i * mixed.length / 720)];
    const b = whole[Math.floor(i * whole.length / 720)];
    return {
      rows: [printed(a.text), printed(b.text)],
      keys: [a.text, b.text],
      features: { bottom: [...a.bottom, ...b.bottom], whole: [...a.whole, ...b.whole] },
    };
  });
}

const pairs = catalog();
const featuresOf = new Map(pairs.flatMap(pair => pair.keys.map(text => [text, pair.features] as const)));
const listed = pairs.flatMap(pair => pair.rows);
const first = printed("1 1/2 - 1 1/6"), second = printed("1 1/2 - 1");

function read(rows: Rows) {
  const features = featuresOf.get(key(rows));
  const parsed = features && fracSubRegistration.read(rows);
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
  const rows = pairs.filter(pair => hasFeatures(fracSubMixedThenWholeRegistration, pair.features, limits))
    .flatMap(pair => pair.rows);
  const mapped = new Map(rows.slice(0, -1).map((item, i) => [key(item), rows[i + 1]]));
  known.set(limits, mapped);
  return mapped;
}

function example(rows: Rows) {
  const parsed = read(rows);
  if (!parsed) throw new Error("The example is outside the subtraction review");
  return { rows, answer: parsed.answer, steps: parsed.steps };
}

export const fracSubMixedThenWholeRegistration: ShapeRegistration = {
  id: "frac.sub-mixed-then-whole", working: "fractions", read,
  limits: { bottom: allWithin(2, 20), whole: allWithin(1, 8) },
  ordered: {
    asked: () => true,
    next: (rows, limits) => successors(limits).get(key(rows)) ?? null,
    lengths: count => [1, 2, 4, 8].filter(length => length <= count),
  },
  space: listed,
  cases: [
    { name: "mixed subtraction with reduction then subtract a whole", limits: wide },
    { name: "one mixed and whole pair", limits: tight },
  ],
  smallSpaces: [{ name: "the one pair in the first whole-number range", limits: tight, questions: [first, second] }],
  witnesses: [
    { limit: "bottom", limits: { ...wide, bottom: range(2, 6) }, inside: first,
      outside: printed("5 1/2 - 1 1/10") },
    { limit: "whole", limits: { ...wide, whole: range(1, 1) }, inside: second, outside: printed("6 1/2 - 1 1/6") },
  ],
  harder: [{ name: "align unlike denominators then reduce", easier: second, harder: first }],
  examples: [{ name: "mixed difference", ...example(first) }, { name: "subtract a whole", ...example(second) }],
  refusedLimits: [{ name: "two fractions cannot have unlike denominators within halves", raw: { ...wide, bottom: range(2, 2) }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "same denominators", rows: printed("4 3/5 - 1 1/5") },
    { name: "would require borrowing", rows: printed("4 1/2 - 1 5/6") },
    { name: "already in simplest form", rows: printed("4 1/2 - 1 1/3") },
    { name: "whole minuend", rows: printed("4 - 1 1/2") },
  ],
};
