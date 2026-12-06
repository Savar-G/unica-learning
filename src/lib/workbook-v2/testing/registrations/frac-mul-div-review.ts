import { evaluate, expressionIn, fractionAnswer, line as printedLine, said, simplest } from "../fraction-facts";
import { choiceLimit, oftenWide, rangeLimit, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import type { Range } from "../../shapes/shape";

const bottom = { min: 2, max: 12 };
const WIDE = { bottom, result: "any", operation: "either" };
const range = (min: number, max: number) => ({ min, max });
const line = (expression: string) => printedLine(expression.replaceAll("/", "⁄"));
const kind = (top: number, bottom: number) => top % bottom === 0 ? "whole" : top > bottom ? "mixed" : "proper";

function read(rows: Rows) {
  const expression = expressionIn(rows)?.replaceAll("⁄", "/").trim() ?? "";
  const m = /^([1-9]\d*)\/([1-9]\d*) *([×÷]) *([1-9]\d*)\/([1-9]\d*)$/.exec(expression);
  if (!m) return null;
  const [a, b, c, d] = [Number(m[1]), Number(m[2]), Number(m[4]), Number(m[5])];
  if (a >= b || c >= d || b > 12 || d > 12) return null;
  const exact = evaluate(expression);
  if (!exact || exact[0] <= BigInt(0)) return null;
  const divided = m[3] === "÷";
  const key = simplest(exact), raw = `${exact[0]}/${exact[1]}`;
  const multiply = `${a}/${b} × ${divided ? `${d}/${c}` : `${c}/${d}`}`;
  return {
    answer: fractionAnswer("fraction", key),
    features: { bottom: [b, d], result: kind(Number(exact[0]), Number(exact[1])), operation: divided ? "divide" : "multiply" },
    widths: { characters: key.length * 100 + m[1].length + m[2].length + m[4].length + m[5].length + 2 },
    steps: [
      ...(divided ? [`${a}/${b} ÷ ${c}/${d} = ${multiply}`] : []),
      `${multiply} = ${raw}`, ...(raw === key ? [] : [`${raw} = ${key}`]), key,
    ].map(said),
  };
}

const printedBottom = rangeLimit(2, 12);
const resultRule = oftenWide(choiceLimit(["proper", "mixed", "whole"], "any"), "any");
const operationRule = choiceLimit(["multiply", "divide"], "either");

function calculate(limits: Limits) {
  const input = limits.bottom as Range;
  let count = 0, low = Infinity, high = -Infinity, maxWidth = -1;
  let easiest: Rows = [], hardest: Rows = [], widest: Rows = [];
  for (let b = input.min; b <= input.max; b++) for (let d = input.min; d <= input.max; d++) {
    for (let a = 1; a < b; a++) for (let c = 1; c < d; c++) for (const sign of ["×", "÷"]) {
      const divide = sign === "÷";
      if (!operationRule.allows(divide ? "divide" : "multiply", limits.operation)) continue;
      const first = divide ? a * d : a * c, second = divide ? b * c : b * d;
      if (!resultRule.allows(kind(first, second), limits.result)) continue;
      count++;
      const row = () => line(`${a}/${b} ${sign} ${c}/${d}`);
      const rank = Number(divide) * 200 + b * d;
      if (rank < low) { low = rank; easiest = row(); }
      if (rank > high) { high = rank; hardest = row(); }
      const width = simplest([BigInt(first), BigInt(second)]).length * 100 + `${a}/${b}${c}/${d}`.length;
      if (width > maxWidth) { maxWidth = width; widest = row(); }
    }
  }
  return { count, easiest, hardest, widest };
}

const cache = new WeakMap<Limits, ReturnType<typeof calculate>>();
function space(limits: Limits) {
  const found = cache.get(limits);
  if (found) return found;
  const result = calculate(limits);
  cache.set(limits, result);
  return result;
}

export const fracMulDivReviewRegistration: ShapeRegistration = {
  id: "frac.mul-div-review", working: "fractions",
  limits: {
    bottom: { ...printedBottom, allows: (feature, limit) => Array.isArray(feature) && feature.every(n => printedBottom.allows(n, limit)) },
    result: resultRule, operation: operationRule,
  },
  read,
  space: {
    count: l => space(l).count, easiest: l => space(l).easiest, hardest: l => space(l).hardest, widest: l => space(l).widest,
  },
  cases: [
    { name: "all products and quotients", limits: WIDE },
    { name: "a mixed quotient", limits: { ...WIDE, result: "mixed" } },
    { name: "multiplication on a grouped row", limits: { ...WIDE, operation: "multiply" } },
  ],
  smallSpaces: [
    { name: "halves", limits: { ...WIDE, bottom: range(2, 2) }, questions: ["1/2 × 1/2", "1/2 ÷ 1/2"].map(line) },
  ],
  witnesses: [
    { limit: "bottom", limits: { ...WIDE, bottom: range(2, 5) }, inside: line("1/2 ÷ 1/3"), outside: line("1/2 ÷ 1/6") },
    { limit: "operation", limits: { ...WIDE, operation: "divide" }, inside: line("1/2 ÷ 1/3"), outside: line("1/2 × 1/3") },
    { limit: "result", limits: { ...WIDE, result: "mixed" }, inside: line("1/2 ÷ 1/3"), outside: line("1/2 × 1/3") },
  ],
  harder: [{ name: "taking the reciprocal", easier: line("1/2 × 1/3"), harder: line("1/2 ÷ 1/3") }],
  examples: [
    { name: "divide by inverting the divisor", rows: line("1/2 ÷ 1/3"), answer: fractionAnswer("fraction", "1 1/2"),
      steps: ["1/2 ÷ 1/3 = 1/2 × 3/1", "1/2 × 3/1 = 3/2", "3/2 = 1 1/2", "1 1/2"].map(said) },
    { name: "do not flip a factor", rows: line("1/2 × 2/3"), answer: fractionAnswer("fraction", "1/3"),
      steps: ["1/2 × 2/3 = 2/6", "2/6 = 1/3", "1/3"].map(said) },
  ],
  refusedLimits: [{ name: "halves cannot make a mixed answer", raw: { ...WIDE, bottom: range(2, 2), result: "mixed" }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "additive sign", rows: line("1/2 + 1/3") },
    { name: "zero divisor", rows: line("1/2 ÷ 0/3") },
    { name: "mixed factor", rows: line("2 1/2 × 1/3") },
  ],
};
