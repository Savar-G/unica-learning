import fc from "fast-check";
import { expressionIn, isLowest, line as printedLine } from "../fraction-facts";
import { hasFeatures, rangeLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import { fracAddRegistration } from "./frac-add";

const range = (min: number, max: number) => ({ min, max });
const wide = { bottom: range(2, 20), whole: range(1, 12) };
const tight = { bottom: range(2, 15), whole: range(1, 2) };
const printed = (expression: string): Rows => printedLine(expression.replaceAll("/", "⁄"));
const key = (rows: Rows) => expressionIn(rows)?.replaceAll("⁄", "/").trim().replace(/ *\+ */g, " + ") ?? "";
const through = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, index) => min + index);
const wholes = through(1, 12);
const numeratorChoices = (denominator: number) =>
  denominator === 1 ? [0] : through(1, denominator - 1).filter(top => isLowest(top, denominator));
const show = (whole: number, top: number, bottom: number) => top ? `${whole ? `${whole} ` : ""}${top}/${bottom}` : String(whole);

function leastMultiple(a: number, b: number) {
  let common = b;
  while (common % a !== 0) common += b;
  return common;
}

type Entry = { text: string; bottom: number[]; whole: number[] };
type Scenario = "proper" | "one-mixed" | "two-mixed-below" | "two-mixed-above";

function examples(scenario: Scenario): Entry[] {
  const result: Entry[] = [];
  const last = scenario === "two-mixed-above";
  const mixed = scenario !== "proper";
  const bothMixed = last || scenario === "two-mixed-below";
  const band = last ? through(12, 20) : through(2, 11);
  for (const d of band) for (const e of band) {
    if (d === e) continue;
    const common = leastMultiple(d, e);
    if (scenario === "two-mixed-below" && common < 12) continue;
    for (const n of numeratorChoices(d)) for (const m of numeratorChoices(e)) {
      const sum = n * common / d + m * common / e;
      const reduces = sum !== common && !isLowest(sum, common);
      if (scenario !== "one-mixed" && !reduces) continue;
      if (mixed && (last ? sum <= common : sum >= common)) continue;
      for (const a of mixed ? wholes : [0]) for (const b of bothMixed ? wholes : [0]) {
        result.push({
          text: `${show(a, n, d)} + ${show(b, m, e)}`,
          bottom: [d, e],
          whole: [a, b].filter(Boolean),
        });
      }
    }
  }
  return result;
}

function catalog() {
  const source = [
    examples("proper"), examples("one-mixed"), examples("two-mixed-below"), examples("two-mixed-above"),
  ];
  const size = Math.min(256, ...source.map(group => group.length));
  return Array.from({ length: size }, (_, i) => {
    const entries = source.map(group => group[Math.floor(i * group.length / size)]);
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
  "1/2 + 1/6", "1 1/2 + 1/3", "1 1/6 + 1 1/10", "1 5/12 + 1 11/15",
].map(printed);

function read(rows: Rows) {
  const features = featuresOf.get(key(rows));
  const parsed = features && fracAddRegistration.read(rows);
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
  const rows = groups.filter(group => hasFeatures(fracAddLargestDenominatorLastRegistration, group.features, limits))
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

export const fracAddLargestDenominatorLastRegistration: ShapeRegistration = {
  id: "frac.add-largest-denominator-last", working: "fractions", read,
  limits: { bottom: allWithin(2, 20, [5, 18]), whole: allWithin(1, 12, [1, 1]) },
  ordered: {
    asked: () => true,
    next: (rows, limits) => successors(limits).get(key(rows)) ?? null,
    lengths: count => [1, 2, 4, 8].filter(length => length <= count),
  },
  space: listed,
  cases: [
    { name: "proper and mixed sums, with large denominators last", limits: wide },
    { name: "one group of sums", limits: tight },
  ],
  smallSpaces: [{ name: "one starting group", limits: tight, questions: [first, second, third, last] }],
  witnesses: [
    { limit: "bottom", limits: { ...wide, bottom: range(2, 15) },
      inside: first, outside: sample("bottom", values => values.some(value => value > 15)) },
    { limit: "whole", limits: { ...wide, whole: range(1, 2) }, inside: first,
      outside: sample("whole", values => values.some(value => value > 2)) },
  ],
  harder: [{ name: "carry and simplify with larger denominators", easier: first, harder: last }],
  examples: [{ name: "one mixed addend", ...example(second) }, { name: "mixed addends with larger denominators", ...example(last) }],
  refusedLimits: [{
    name: "the final case needs larger denominators", raw: { ...wide, bottom: range(2, 11) }, problem: "no question meets these limits",
  }],
  refusedRows: [
    { name: "equal denominators", rows: printed("3 2/5 + 1 1/5") },
    { name: "whole addend", rows: printed("2 + 3/4") },
    { name: "unreduced final case", rows: printed("3 1/17 + 1 2/19") },
  ],
};
