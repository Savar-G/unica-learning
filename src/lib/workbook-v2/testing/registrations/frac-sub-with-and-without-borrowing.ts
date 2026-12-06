import { expressionIn, isLowest, line as printedLine } from "../fraction-facts";
import { hasFeatures, rangeLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import { fracSubRegistration } from "./frac-sub";

const range = (min: number, max: number) => ({ min, max });
const wide = { bottom: range(2, 20), whole: range(1, 7) };
const tight = { bottom: range(2, 3), whole: range(1, 2) };
const printed = (expression: string): Rows => printedLine(expression.replaceAll("/", "⁄").replace(" - ", " − "));
const key = (rows: Rows) => expressionIn(rows)?.replaceAll("⁄", "/").replaceAll("−", "-").trim().replace(/ *- */g, " - ") ?? "";
const through = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, index) => min + index);
const wholes = through(1, 7);
const numeratorChoices = (denominator: number) =>
  denominator === 1 ? [0] : through(1, denominator - 1).filter(top => isLowest(top, denominator));
const show = (whole: number, top: number, bottom: number) => top ? `${whole ? `${whole} ` : ""}${top}/${bottom}` : String(whole);

type Entry = { text: string; bottom: number[]; whole: number[] };

function numbers(borrow: boolean) {
  const fractions: [number, number, number, number][] = [];
  const range = through(2, 20);
  const whole = wholes.flatMap(a => wholes.filter(b => borrow ? a > b : a >= b).map(b => [a, b] as const));
  for (const d of range) for (const e of range) {
    if (d === e) continue;
    for (const n of numeratorChoices(d)) for (const m of numeratorChoices(e)) {
      const diff = n * e - m * d;
      if (diff !== 0 && (diff < 0) === borrow) fractions.push([d, e, n, m]);
    }
  }
  return {
    size: fractions.length * whole.length,
    at(index: number): Entry {
      const [d, e, n, m] = fractions[Math.floor(index / whole.length)];
      const [a, b] = whole[index % whole.length];
      return { text: `${show(a, n, d)} - ${show(b, m, e)}`, bottom: [d, e], whole: [a, b] };
    },
  };
}

function catalog() {
  const source = [numbers(false), numbers(true)];
  const size = 256;
  return Array.from({ length: size }, (_, i) => {
    const entries = source.map(group => group.at(Math.floor(i * group.size / size)));
    return {
      keys: entries.map(entry => entry.text),
      rows: entries.map(entry => printed(entry.text)),
      features: { bottom: entries.flatMap(entry => entry.bottom), whole: entries.flatMap(entry => entry.whole) },
    };
  });
}

const groups = catalog();
const featuresOf = new Map(groups.flatMap(group => group.keys.map(text => [text, group.features] as const)));
const listed = groups.flatMap(group => group.rows);
const first = printed("1 1/2 - 1 1/3"), second = printed("2 1/2 - 1 2/3");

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
  const rows = groups.filter(group => hasFeatures(fracSubWithAndWithoutBorrowingRegistration, group.features, limits))
    .flatMap(group => group.rows);
  const mapped = new Map(rows.slice(0, -1).map((item, i) => [key(item), rows[i + 1]]));
  known.set(limits, mapped);
  return mapped;
}

function example(rows: Rows) {
  const parsed = read(rows);
  if (!parsed) throw new Error("The example is outside the subtraction review");
  return { rows, answer: parsed.answer, steps: parsed.steps };
}

function sample(limit: "bottom" | "whole", allows: (values: readonly number[]) => boolean): Rows {
  const found = groups.find(group => allows(group.features[limit]));
  if (!found) throw new Error("The subtraction review has no witness");
  return found.rows[0];
}

export const fracSubWithAndWithoutBorrowingRegistration: ShapeRegistration = {
  id: "frac.sub-with-and-without-borrowing", working: "fractions", read,
  limits: { bottom: allWithin(2, 20), whole: allWithin(1, 7) },
  ordered: {
    asked: () => true,
    next: (rows, limits) => successors(limits).get(key(rows)) ?? null,
    lengths: count => [1, 2, 4, 8].filter(length => length <= count),
  },
  space: listed,
  cases: [
    { name: "mixed differences with and without borrowing", limits: wide },
    { name: "two differences in order", limits: tight },
  ],
  smallSpaces: [{ name: "one starting group", limits: tight, questions: [first, second] }],
  witnesses: [
    { limit: "bottom", limits: { ...wide, bottom: range(2, 3) },
      inside: first, outside: sample("bottom", values => values.some(value => value > 3)) },
    { limit: "whole", limits: { ...wide, whole: range(1, 2) }, inside: first,
      outside: sample("whole", values => values.some(value => value > 2)) },
  ],
  harder: [{ name: "borrow in the second difference", easier: first, harder: second }],
  examples: [{ name: "no borrowing", ...example(first) }, { name: "borrowing", ...example(second) }],
  refusedLimits: [{
    name: "the pair needs unlike denominators", raw: { ...wide, bottom: range(2, 2) }, problem: "no question meets these limits",
  }],
  refusedRows: [
    { name: "equal denominators", rows: printed("3 2/5 - 1 1/5") },
    { name: "negative difference", rows: printed("1/2 - 2 3/4") },
    { name: "whole subtrahend", rows: printed("3 1/17 - 1") },
  ],
};
