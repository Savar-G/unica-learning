import { evaluate, expressionIn, fractionAnswer, line as printedLine, said, simplest } from "../fraction-facts";
import { oftenWide, rangeLimit, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import type { Range } from "../../shapes/shape";

const bottom = { min: 2, max: 12 }, common = { min: 2, max: 132 };
const WIDE = { bottom, common };
const range = (min: number, max: number) => ({ min, max });
const line = (expression: string) => printedLine(expression.replaceAll("-", "−").replaceAll("/", "⁄"));

function commonOf(a: number, b: number): number {
  let shared = b;
  while (shared % a !== 0) shared += b;
  return shared;
}

function read(rows: Rows) {
  const expression = expressionIn(rows)?.replaceAll("⁄", "/").replaceAll("−", "-").trim() ?? "";
  const match = /^([1-9]\d*)\/([1-9]\d*) *([+-]) *([1-9]\d*)\/([1-9]\d*)$/.exec(expression);
  if (!match) return null;
  const a = Number(match[1]), b = Number(match[2]), c = Number(match[4]), d = Number(match[5]);
  if (a >= b || c >= d || b === d || b > 12 || d > 12) return null;
  const exact = evaluate(expression);
  if (!exact || exact[0] < BigInt(0)) return null;
  const key = simplest(exact), shared = commonOf(b, d);
  const sign = match[3];
  const [topA, topB] = [(a * shared) / b, (c * shared) / d];
  const unreduced = `${sign === "+" ? topA + topB : topA - topB}/${shared}`;
  const combined = `${topA}/${shared} ${sign} ${topB}/${shared}`;
  const steps = [`${a}/${b} ${sign} ${c}/${d} = ${combined}`, `${combined} = ${unreduced}`,
    ...(unreduced === key ? [] : [`${unreduced} = ${key}`]), key];
  return {
    answer: fractionAnswer("fraction", key), features: { bottom: [b, d], common: shared },
    widths: { characters: key.length * 100 + match[1].length + match[2].length + match[4].length + match[5].length + 2 },
    steps: steps.map(said),
  };
}

function quickKey(top: number, bottom: number): string {
  const whole = Math.floor(top / bottom), rest = top % bottom;
  if (rest === 0) return String(whole);
  let fractionTop = rest, fractionBottom = bottom;
  for (let factor = rest; factor > 1; factor--) {
    if (rest % factor !== 0 || bottom % factor !== 0) continue;
    fractionTop = rest / factor;
    fractionBottom = bottom / factor;
    break;
  }
  return `${whole ? `${whole} ` : ""}${fractionTop}/${fractionBottom}`;
}

function calculate(limits: Limits) {
  const inputs = limits.bottom as Range, common = limits.common as Range;
  let count = 0, low = Infinity, high = -Infinity, maxWidth = -1;
  let easiest: Rows = [], hardest: Rows = [], widest: Rows = [];
  for (let b = inputs.min; b <= inputs.max; b++) for (let d = inputs.min; d <= inputs.max; d++) {
    if (b === d) continue;
    const denominator = commonOf(b, d);
    if (denominator < common.min || denominator > common.max) continue;
    for (let a = 1; a < b; a++) for (let c = 1; c < d; c++) for (const sign of ["+", "-"]) {
      const top = (a * denominator) / b + (sign === "+" ? 1 : -1) * (c * denominator) / d;
      if (top < 0) continue;
      const question = () => line(`${a}/${b} ${sign} ${c}/${d}`);
      count++;
      const rank = denominator * 2 + Number(sign === "-");
      if (rank < low) { low = rank; easiest = question(); }
      if (rank > high) { high = rank; hardest = question(); }
      const width = quickKey(top, denominator).length * 100 + `${a}/${b}${c}/${d}`.length;
      if (width > maxWidth) { maxWidth = width; widest = question(); }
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

const printedBottom = rangeLimit(2, 12);
export const fracAddSubReviewRegistration: ShapeRegistration = {
  id: "frac.add-sub-review", working: "fractions",
  limits: {
    bottom: { ...printedBottom, allows: (feature, limit) => Array.isArray(feature) && feature.every(n => printedBottom.allows(n, limit)) },
    common: oftenWide(rangeLimit(2, 132), common),
  },
  read,
  space: {
    count: l => space(l).count, easiest: l => space(l).easiest, hardest: l => space(l).hardest, widest: l => space(l).widest,
  },
  cases: [
    { name: "all unlike denominators", limits: WIDE },
    { name: "least common denominator up to twelve", limits: { ...WIDE, common: range(2, 12) } },
  ],
  smallSpaces: [{ name: "halves and thirds", limits: { ...WIDE, bottom: range(2, 3) },
    questions: ["1/2 + 1/3", "1/2 - 1/3", "1/2 + 2/3", "1/3 + 1/2", "2/3 + 1/2", "2/3 - 1/2"].map(line) }],
  witnesses: [
    { limit: "bottom", limits: { ...WIDE, bottom: range(2, 5) }, inside: line("1/2 + 1/3"), outside: line("1/2 + 1/6") },
    { limit: "common", limits: { ...WIDE, common: range(2, 10) }, inside: line("1/2 + 1/3"), outside: line("1/3 + 1/4") },
  ],
  harder: [{ name: "larger common denominator", easier: line("1/2 + 1/3"), harder: line("4/5 - 1/6") }],
  examples: [
    { name: "addition carries to a mixed number", rows: line("1/2 + 2/3"), answer: fractionAnswer("fraction", "1 1/6"),
      steps: ["1/2 + 2/3 = 3/6 + 4/6", "3/6 + 4/6 = 7/6", "7/6 = 1 1/6", "1 1/6"].map(said) },
    { name: "ordered subtraction", rows: line("2/3 - 1/2"), answer: fractionAnswer("fraction", "1/6"),
      steps: ["2/3 - 1/2 = 4/6 - 3/6", "4/6 - 3/6 = 1/6", "1/6"].map(said) },
  ],
  refusedLimits: [{ name: "only one denominator", raw: { ...WIDE, bottom: range(3, 3) }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "negative answer", rows: line("1/3 - 1/2") },
    { name: "like denominators", rows: line("1/3 + 2/3") },
    { name: "multiplicative sign", rows: line("1/2 × 1/3") },
    { name: "mixed operand", rows: line("2 1/2 + 1/3") },
  ],
};
