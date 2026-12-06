import { expressionIn, isLowest, line as printedLine } from "../fraction-facts";
import { isInside, rangeLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import { fracAddRegistration } from "./frac-add";

const range = (min: number, max: number) => ({ min, max });
const row = (text: string): Rows => printedLine(text.replaceAll("/", "⁄"));
const wide = { bottom: range(2, 12), whole: range(1, 4) };
const tight = { bottom: range(2, 3), whole: range(1, 1) };
const first = row("1 + 1 1/2"), second = row("1/2 + 1/3");
const denominators = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const integers = [1, 2, 3, 4];
const tops = (d: number) => Array.from({ length: d - 1 }, (_, index) => index + 1).filter(n => isLowest(n, d));

const mixed = denominators.flatMap(d => tops(d).flatMap(n => integers.flatMap(a => integers.map(b => ({
  rows: row(`${a} + ${b} ${n}/${d}`), whole: [a, b], bottom: d,
})))));
const proper = denominators.flatMap(d => denominators.filter(e => d !== e).flatMap(e =>
  tops(d).flatMap(n => tops(e).map(m => ({ rows: row(`${n}/${d} + ${m}/${e}`), bottom: [d, e] })))));
const pairs = mixed.map((a, index) => {
  const b = proper[Math.floor(index * proper.length / mixed.length)];
  return { questions: [a.rows, b.rows], features: { whole: a.whole, bottom: [a.bottom, ...b.bottom] } };
});
const key = (rows: Rows) => expressionIn(rows)?.replaceAll("⁄", "/").trim().replace(/ *\+ */g, " + ") ?? "";
const facts = new Map(pairs.flatMap(pair => pair.questions.map(rows => [key(rows), pair.features] as const)));

function read(rows: Rows) {
  const features = facts.get(key(rows));
  const printed = features && fracAddRegistration.read(rows);
  return printed && features ? { ...printed, features } : null;
}
const all: Rows[] = pairs.flatMap(pair => pair.questions);

function limitsOf(min: number, max: number): LimitRule {
  const base = rangeLimit(min, max);
  return { ...base, allows: (value, limit) => Array.isArray(value) && value.every(part => base.allows(part, limit)) };
}

const known = new WeakMap<Limits, ReadonlyMap<string, Rows>>();
function successors(limits: Limits) {
  const old = known.get(limits);
  if (old) return old;
  const rows = pairs.filter(pair => {
    const parsed = read(pair.questions[0]);
    return parsed !== null && isInside(addWholeThenFractionsRegistration, parsed, limits);
  }).flatMap(pair => pair.questions);
  const next = new Map(rows.slice(0, -1).map((item, index) => [key(item), rows[index + 1]]));
  known.set(limits, next);
  return next;
}

export const addWholeThenFractionsRegistration: ShapeRegistration = {
  id: "frac.add-whole-then-fractions", working: "fractions", read,
  limits: { bottom: limitsOf(2, 12), whole: limitsOf(1, 4) },
  ordered: {
    asked: () => true,
    next: (rows, limits) => successors(limits).get(key(rows)) ?? null,
    lengths: count => [1, 2, 4, 8].filter(length => length <= count),
  },
  space: all,
  cases: [
    { name: "whole sums then unlike fractions", limits: wide },
    { name: "one pair on two denominators", limits: tight },
  ],
  smallSpaces: [{ name: "only the first pair", limits: tight, questions: [first, second] }],
  witnesses: [
    { limit: "bottom", limits: { ...wide, bottom: range(2, 3) }, inside: first, outside: row("1 + 1 1/4") },
    { limit: "whole", limits: { ...wide, whole: range(1, 1) }, inside: first, outside: row("2 + 1 1/2") },
  ],
  harder: [{ name: "whole and mixed operands", easier: second, harder: first }],
  examples: [{ name: "the first sum", rows: first, ...worked(first) }, { name: "the second sum", rows: second, ...worked(second) }],
  refusedLimits: [{ name: "two unlike denominators cannot both be halves", raw: { ...wide, bottom: range(2, 2) }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "mixed operand first", rows: row("1 1/2 + 1") },
    { name: "like denominators", rows: row("1/4 + 3/4") },
  ],
};

function worked(rows: Rows) {
  const result = fracAddRegistration.read(rows);
  if (!result) throw new Error("The proof expression could not be read");
  return { answer: result.answer, steps: result.steps };
}
