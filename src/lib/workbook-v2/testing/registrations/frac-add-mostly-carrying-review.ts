import { expressionIn, isLowest, line as printedLine } from "../fraction-facts";
import { hasFeatures, rangeLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import { fracAddRegistration } from "./frac-add";

const range = (min: number, max: number) => ({ min, max });
const wide = { bottom: range(2, 20), whole: range(1, 9) };
const tight = { bottom: range(2, 3), whole: range(1, 2) };
const printed = (expression: string): Rows => printedLine(expression.replaceAll("/", "⁄"));
const key = (rows: Rows) => expressionIn(rows)?.replaceAll("⁄", "/").trim().replace(/ *\+ */g, " + ") ?? "";
const through = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, index) => min + index);
const wholes = through(1, 9);
const numeratorChoices = (denominator: number) =>
  denominator === 1 ? [0] : through(1, denominator - 1).filter(top => isLowest(top, denominator));
const show = (whole: number, top: number, bottom: number) => top ? `${whole ? `${whole} ` : ""}${top}/${bottom}` : String(whole);

function leastMultiple(a: number, b: number) {
  let common = b;
  while (common % a !== 0) common += b;
  return common;
}

type Entry = { text: string; bottom: number[]; whole: number[] };
function examples(mixed: boolean, carries: boolean): Entry[] {
  const result: Entry[] = [];
  const denominators = through(2, 20);
  const whole = mixed ? wholes : [0];
  for (const d of denominators) for (const e of denominators) {
    if (d === e) continue;
    const common = leastMultiple(d, e);
    if (common > 36) continue;
    for (const n of numeratorChoices(d)) for (const m of numeratorChoices(e)) {
      const sum = n * common / d + m * common / e;
      if (sum === common || (sum > common) !== carries) continue;
      for (const a of whole) for (const b of whole) result.push({
        text: `${show(a, n, d)} + ${show(b, m, e)}`,
        bottom: [d, e],
        whole: [a, b].filter(Boolean),
      });
    }
  }
  return result;
}

function catalog() {
  const below = examples(false, false);
  const above = examples(false, true);
  const mixed = examples(true, true);
  const size = Math.min(192, below.length, above.length, Math.floor(mixed.length / 2));
  return Array.from({ length: size }, (_, i) => {
    const mixedAt = Math.floor(i * mixed.length / size);
    const entries = [
      below[Math.floor(i * below.length / size)],
      above[Math.floor(i * above.length / size)],
      mixed[mixedAt], mixed[mixedAt + 1],
    ];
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
const [first, second, third, last] = [
  "1/2 + 1/3", "1/2 + 2/3", "1 1/2 + 1 2/3", "1 1/2 + 2 2/3",
].map(printed);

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
  const rows = groups.filter(group => hasFeatures(fracAddMostlyCarryingReviewRegistration, group.features, limits))
    .flatMap(group => group.rows);
  const mapped = new Map(rows.slice(0, -1).map((item, i) => [key(item), rows[i + 1]]));
  known.set(limits, mapped);
  return mapped;
}

function example(rows: Rows) {
  const parsed = read(rows);
  if (!parsed) throw new Error("The example is outside the addition review");
  return { rows, answer: parsed.answer, steps: parsed.steps };
}

function sample(limit: "bottom" | "whole", allows: (values: readonly number[]) => boolean): Rows {
  const found = groups.find(group => allows(group.features[limit]));
  if (!found) throw new Error("The addition review has no witness");
  return found.rows[0];
}

export const fracAddMostlyCarryingReviewRegistration: ShapeRegistration = {
  id: "frac.add-mostly-carrying-review", working: "fractions", read,
  limits: { bottom: allWithin(2, 20), whole: allWithin(1, 9) },
  ordered: {
    asked: () => true,
    next: (rows, limits) => successors(limits).get(key(rows)) ?? null,
    lengths: count => [1, 2, 4, 8].filter(length => length <= count),
  },
  space: listed,
  cases: [
    { name: "proper and mixed sums, with three carrying sums", limits: wide },
    { name: "one group of sums", limits: tight },
  ],
  smallSpaces: [{ name: "one starting group", limits: tight, questions: [first, second, third, last] }],
  witnesses: [
    { limit: "bottom", limits: { ...wide, bottom: range(2, 3) },
      inside: first, outside: sample("bottom", values => values.some(value => value > 3)) },
    { limit: "whole", limits: { ...wide, whole: range(1, 2) }, inside: first,
      outside: sample("whole", values => values.some(value => value > 2)) },
  ],
  harder: [{ name: "carry while adding mixed numbers", easier: first, harder: last }],
  examples: [{ name: "proper fractions carry", ...example(second) }, { name: "two mixed numbers carry", ...example(last) }],
  refusedLimits: [{
    name: "two halves cannot give the two required unlike cases", raw: { ...wide, bottom: range(2, 2) }, problem: "no question meets these limits",
  }],
  refusedRows: [
    { name: "equal denominators", rows: printed("3 2/5 + 1 1/5") },
    { name: "whole addend", rows: printed("2 + 3/4") },
    { name: "common denominator exceeds 36", rows: printed("3 1/17 + 1 2/19") },
  ],
};
