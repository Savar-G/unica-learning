import { expressionIn, isLowest, line as printedLine } from "../fraction-facts";
import { choiceLimit, hasFeatures, rangeLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import { fracAddRegistration } from "./frac-add";

const range = (min: number, max: number) => ({ min, max });
const wide = { bottom: range(2, 20), whole: range(1, 9), relation: "any", reduction: "any", regroup: "any" };
const tight = { bottom: range(2, 4), whole: range(1, 2), relation: "equal", reduction: "required", regroup: "mixed-only" };
const printed = (expression: string): Rows => printedLine(expression.replaceAll("/", "⁄"));
const key = (rows: Rows) => expressionIn(rows)?.replaceAll("⁄", "/").trim().replace(/ *\+ */g, " + ") ?? "";
const numbers = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, index) => index + min);
const denominators = numbers(2, 20);
const numerators = new Map(denominators.map(bottom => [bottom, numbers(1, bottom - 1).filter(n => isLowest(n, bottom))]));
const wholes = numbers(1, 9);

function leastMultiple(a: number, b: number) {
  let candidate = a;
  while (candidate % b) candidate += a;
  return candidate;
}
const relations = ["equal", "unlike"] as const;
const reductions = ["required", "none"] as const;
type Relation = (typeof relations)[number];
type Reduction = (typeof reductions)[number];

type Sum = "below" | "above" | "exact";
function terms(relation: Relation, reduction: Reduction, regroup: Sum) {
  const result: { d: number; e: number; n: number; m: number }[] = [];
  for (const d of denominators) for (const e of denominators) {
    if ((d === e) !== (relation === "equal")) continue;
    const common = leastMultiple(d, e);
    for (const n of numerators.get(d) ?? []) for (const m of numerators.get(e) ?? []) {
      const top = n * common / d + m * common / e;
      const needsReduction = top !== common && !isLowest(top, common);
      const sum = top < common ? "below" : top > common ? "above" : "exact";
      if (needsReduction === (reduction === "required") && sum === regroup) result.push({ d, e, n, m });
    }
  }
  return result;
}

function family(relation: Relation, reduction: Reduction, proper: Sum, second: Sum) {
  const operands = terms(relation, reduction, proper);
  const mixed = terms(relation, reduction, second).flatMap(terms => wholes.map(whole => ({ ...terms, whole })));
  const size = Math.min(96, operands.length, mixed.length);
  return Array.from({ length: size }, (_, index) => {
    const a = operands[Math.floor(index * operands.length / size)];
    const b = mixed[Math.floor(index * mixed.length / size)];
    const keys = [`${a.n}/${a.d} + ${a.m}/${a.e}`, `${b.whole} ${b.n}/${b.d} + ${b.m}/${b.e}`];
    return {
      keys,
      rows: keys.map(printed),
      features: { bottom: [a.d, a.e, b.d, b.e], whole: b.whole, relation, reduction, regroup: second === "above" },
    };
  });
}

const alignment = [["below", "above"], ["above", "below"], ["exact", "exact"]] as const;
const pairs = relations.flatMap(relation => reductions.flatMap(reduction =>
  alignment.flatMap(([proper, mixed]) => family(relation, reduction, proper, mixed))));
const featuresOf = new Map(pairs.flatMap(pair => pair.keys.map(text => [text, pair.features] as const)));
const listed = pairs.flatMap(pair => pair.rows);
const first = printed("1/4 + 1/4"), second = printed("1 3/4 + 3/4");

function read(rows: Rows) {
  const features = featuresOf.get(key(rows));
  const parsed = features && fracAddRegistration.read(rows);
  return parsed && features ? { ...parsed, features } : null;
}
const bottomRule = rangeLimit(2, 20);
const bottom: LimitRule = {
  ...bottomRule,
  allows: (feature, limit) => Array.isArray(feature) && feature.every(value => bottomRule.allows(value, limit)),
};

const known = new WeakMap<Limits, ReadonlyMap<string, Rows>>();
function successors(limits: Limits) {
  const old = known.get(limits);
  if (old) return old;
  const rows = pairs.filter(pair => hasFeatures(fracAddFractionsThenMixedRegistration, pair.features, limits))
    .flatMap(pair => pair.rows);
  const mapped = new Map(rows.slice(0, -1).map((item, i) => [key(item), rows[i + 1]]));
  known.set(limits, mapped);
  return mapped;
}

function example(rows: Rows) {
  const parsed = read(rows);
  if (!parsed) throw new Error("The example is outside the addition review");
  return { rows, answer: parsed.answer, steps: parsed.steps };
}

function outside(test: (features: (typeof pairs)[number]["features"]) => boolean): Rows {
  const found = pairs.find(pair => test(pair.features));
  if (!found) throw new Error("The addition review has no witness");
  return found.rows[0];
}

export const fracAddFractionsThenMixedRegistration: ShapeRegistration = {
  id: "frac.add-fractions-then-mixed", working: "fractions", read,
  limits: {
    bottom, whole: rangeLimit(1, 9), relation: choiceLimit(relations, "any"), reduction: choiceLimit(reductions, "any"),
    regroup: { ...choiceLimit(["mixed-only"], "any"), allows: (value, limit) => limit === "any" || value === true },
  },
  ordered: {
    asked: () => true,
    next: (rows, limits) => successors(limits).get(key(rows)) ?? null,
    lengths: count => [1, 2, 4, 8].filter(length => length <= count),
  },
  space: listed,
  cases: [
    { name: "pure fraction and mixed addition", limits: wide },
    { name: "like denominators needing reduction", limits: tight },
    { name: "unlike denominators needing reduction", limits: { ...wide, relation: "unlike", reduction: "required" } },
  ],
  smallSpaces: [{ name: "the first pair in a tight range", limits: tight, questions: [first, second] }],
  witnesses: [
    { limit: "bottom", limits: { ...wide, bottom: range(2, 4) }, inside: first,
      outside: outside(features => features.bottom.some(value => value > 4)) },
    { limit: "whole", limits: { ...wide, whole: range(1, 1) }, inside: second, outside: outside(features => features.whole > 1) },
    { limit: "relation", limits: { ...wide, relation: "equal" }, inside: first, outside: outside(features => features.relation === "unlike") },
    { limit: "reduction", limits: { ...wide, reduction: "required" }, inside: first, outside: outside(features => features.reduction === "none") },
    { limit: "regroup", limits: { ...wide, regroup: "mixed-only" }, inside: first, outside: outside(features => !features.regroup) },
  ],
  harder: [{ name: "add the whole part to the mixed sum", easier: first, harder: second }],
  examples: [{ name: "add and reduce two fractions", ...example(first) }, { name: "add and reduce a mixed sum", ...example(second) }],
  refusedLimits: [{
    name: "two halves give one whole without reduction", raw: { ...tight, bottom: range(2, 2) }, problem: "no question meets these limits",
  }],
  refusedRows: [
    { name: "whole operand instead of a fraction", rows: printed("2 + 1/2") },
    { name: "two mixed numbers", rows: printed("1 1/2 + 2 1/2") },
    { name: "mixed number in the wrong position", rows: printed("1/4 + 1 1/4") },
  ],
};
