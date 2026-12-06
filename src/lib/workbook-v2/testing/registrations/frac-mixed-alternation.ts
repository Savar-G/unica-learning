import { evaluate, expressionIn, fractionAnswer, line as printedLine, said, simplest } from "../fraction-facts";
import { choiceLimit, rangeLimit, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import type { Range } from "../../shapes/shape";

const bottom = { min: 2, max: 20 }, whole = { min: 1, max: 12 };
const WIDE = { bottom, whole, order: "multiply-first" };
const range = (min: number, max: number) => ({ min, max });
const line = (expression: string) => printedLine(expression.replaceAll("/", "⁄"));
interface Part { whole: number; top: number; bottom: number }

function parsed(rows: Rows) {
  const text = expressionIn(rows)?.replaceAll("⁄", "/").trim() ?? "";
  const m = /^([1-9]\d*) ([1-9]\d*)\/([1-9]\d*) *([×÷]) *([1-9]\d*) ([1-9]\d*)\/([1-9]\d*)$/.exec(text);
  if (!m) return null;
  const a = { whole: Number(m[1]), top: Number(m[2]), bottom: Number(m[3]) };
  const b = { whole: Number(m[5]), top: Number(m[6]), bottom: Number(m[7]) };
  if ([a, b].some(p => p.bottom > 20 || p.whole > 12 || p.top >= p.bottom)) return null;
  return { a, b, divided: m[4] === "÷", expression: text };
}
const term = (p: Part) => `${p.whole} ${p.top}/${p.bottom}`;
const numerator = (p: Part) => p.whole * p.bottom + p.top;
const size = (a: Part, b: Part, key: string) => key.length * 100 + term(a).length + term(b).length;
const rank = (a: Part, b: Part, divided: boolean) => 2000 * (a.whole + b.whole) + (divided ? 500 : 0) + a.bottom * b.bottom;
const rowsOf = (a: Part, b: Part, divided: boolean) => line(`${term(a)} ${divided ? "÷" : "×"} ${term(b)}`);

function read(rows: Rows) {
  const read = parsed(rows);
  if (!read) return null;
  const { a, b, divided, expression } = read;
  const exact = evaluate(expression);
  if (!exact || exact[0] <= BigInt(0)) return null;
  const key = simplest(exact), raw = `${exact[0]}/${exact[1]}`;
  const sign = divided ? "÷" : "×";
  const first = `${numerator(a)}/${a.bottom}`, second = `${numerator(b)}/${b.bottom}`;
  const improper = `${first} ${sign} ${second}`;
  const product = `${first} × ${divided ? `${b.bottom}/${numerator(b)}` : second}`;
  return {
    answer: fractionAnswer("fraction", key), features: { bottom: [a.bottom, b.bottom], whole: [a.whole, b.whole], order: null },
    widths: { characters: size(a, b, key) },
    steps: [`${term(a)} ${sign} ${term(b)} = ${improper}`,
      ...(divided ? [`${improper} = ${product}`] : []), `${product} = ${raw}`,
      ...(raw === key ? [] : [`${raw} = ${key}`]), key].map(said),
  };
}

const span = ({ min, max }: Range) => Array.from({ length: max - min + 1 }, (_, i) => min + i);

function printedTable(limits: Limits) {
  const all = span(whole).flatMap(whole =>
    span(bottom).flatMap(bottom => span(range(1, bottom - 1)).map(top => ({ whole, bottom, top }))),
  );
  const inputWhole = limits.whole as Range, inputBottom = limits.bottom as Range;
  const choices = all.flatMap((a, index) => [index, index + Math.trunc(all.length / 3) + 7, index + Math.trunc(all.length / 2) + 23]
    .map(other => ({ a, b: all[other % all.length] })));
  const inside = (part: Part) => part.whole >= inputWhole.min && part.whole <= inputWhole.max
    && part.bottom >= inputBottom.min && part.bottom <= inputBottom.max;
  const candidates = choices.filter(({ a,b }) => inside(a) && inside(b));
  const half = Math.ceil(candidates.length / 2);
  const firstMultiply = limits.order === "multiply-first";
  return candidates.flatMap((pair, i) => {
    const multiply = { ...pair, divided: false };
    const divide = { ...candidates[(i + half) % candidates.length], divided: true };
    return firstMultiply ? [multiply, divide] : [divide, multiply];
  });

}

function calculate(limits: Limits) {
  const table = printedTable(limits);
  const positions = new Map<string, number>();
  let low = Infinity, high = -Infinity, maxWidth = -1;
  let easiest: Rows = [], hardest: Rows = [], widest: Rows = [];
  for (const [i, { a, b, divided }] of table.entries()) {
    const row = rowsOf(a, b, divided);
    positions.set(row.join("\n"), i);
    const hardness = rank(a, b, divided);
    if (hardness < low) { low = hardness; easiest = row; }
    if (hardness > high) { high = hardness; hardest = row; }
    const key = simplest(divided
      ? [BigInt(numerator(a) * b.bottom), BigInt(a.bottom * numerator(b))]
      : [BigInt(numerator(a) * numerator(b)), BigInt(a.bottom * b.bottom)]);
    const width = size(a, b, key);
    if (width > maxWidth) { maxWidth = width; widest = row; }
  }
  return { count: table.length, table, positions, easiest, hardest, widest };
}

const cache = new WeakMap<Limits, ReturnType<typeof calculate>>();
function space(limits: Limits) {
  const previous = cache.get(limits);
  if (previous) return previous;
  const result = calculate(limits);
  cache.set(limits, result);
  return result;
}

function operandRange(wide: Range) {
  const rule = rangeLimit(wide.min, wide.max);
  return { ...rule, allows: (feature: unknown, limit: unknown) => Array.isArray(feature) && feature.every(p => rule.allows(p, limit)) };
}
const onePair = { ...WIDE, bottom: range(2, 2), whole: range(1, 1) };

export const fracMixedAlternationRegistration: ShapeRegistration = {
  id: "frac.mixed-alternation", working: "fractions", limits: {
    bottom: operandRange(bottom), whole: operandRange(whole),
    order: { ...choiceLimit(["divide-first"], "multiply-first"), allows: () => true, printsOnly: true },
  },
  read,
  space: {
    count: l => space(l).count, easiest: l => space(l).easiest, hardest: l => space(l).hardest, widest: l => space(l).widest,
  },
  ordered: {
    asked: () => true,
    next(rows, limits) {
      const { table, positions } = space(limits);
      const normalized = rowsOfParts(rows);
      const found = normalized && positions.get(normalized.join("\n"));
      if (found == null) return null;
      const next = table[found + 1];
      return next ? rowsOf(next.a, next.b, next.divided) : null;
    },
    lengths: count => (count > 400 ? [4] : [1, 2, 4, 8]).filter(length => length <= count),
  },
  cases: [{ name: "whole and fraction parts across the wide band", limits: WIDE },
    { name: "division first", limits: { bottom: range(2, 7), whole: range(3, 4), order: "divide-first" } }],
  smallSpaces: [{ name: "one mixed operand", limits: onePair, questions: ["1 1/2 × 1 1/2", "1 1/2 ÷ 1 1/2"].map(line) }],
  witnesses: [
    { limit: "bottom", limits: { ...WIDE, bottom: range(2, 5) }, inside: line("2 1/2 × 2 1/3"), outside: line("2 1/2 × 2 1/6") },
    { limit: "whole", limits: { ...WIDE, whole: range(1, 3) }, inside: line("3 1/2 ÷ 2 1/3"), outside: line("4 1/2 ÷ 2 1/3") },
  ],
  harder: [{ name: "rewrite a division", easier: line("2 1/2 × 3 1/3"), harder: line("2 1/2 ÷ 3 1/3") }],
  examples: [
    { name: "division flips only the second mixed number", rows: line("2 1/2 ÷ 3 1/3"), answer: fractionAnswer("fraction", "3/4"),
      steps: ["2 1/2 ÷ 3 1/3 = 5/2 ÷ 10/3", "5/2 ÷ 10/3 = 5/2 × 3/10", "5/2 × 3/10 = 15/20", "15/20 = 3/4", "3/4"].map(said) },
  ],
  refusedLimits: [{ name: "too small a denominator", raw: { ...WIDE, bottom: range(1, 2) }, problem: "bottom must be from 2 to 20" }],
  refusedRows: [{ name: "one proper operand", rows: line("1/2 × 1 1/2") },
    { name: "addition", rows: line("1 1/2 + 1 1/2") }],
};

function rowsOfParts(rows: Rows): Rows | null {
  const q = parsed(rows);
  return q ? rowsOf(q.a, q.b, q.divided) : null;
}
