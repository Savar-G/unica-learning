import { evaluate, expressionIn, fractionAnswer, line as printedLine, isLowest, lowest, said, simplest } from "../fraction-facts";
import { choiceLimit, oftenWide, rangeLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";

const line = (expression: string) => printedLine(expression.replaceAll("/", "⁄"));
const range = (min: number, max: number) => ({ min, max });
const WIDE = { bottom: range(2, 10), whole: range(1, 5), left: "any", right: "any", cancel: "allowed", result: "any" };
const inList = (rule: LimitRule): LimitRule => ({
  ...rule, allows: (feature, limit) => Array.isArray(feature) && feature.every(value => rule.allows(value, limit)),
});
const operand = (): LimitRule => {
  const rule = oftenWide(choiceLimit(["whole", "fraction", "mixed", "fraction-or-mixed", "whole-or-fraction"], "any"), "any");
  return { ...rule, allows: (actual, limit) => rule.allows(actual, limit) ||
    (limit === "fraction-or-mixed" && (actual === "fraction" || actual === "mixed")) ||
    (limit === "whole-or-fraction" && (actual === "whole" || actual === "fraction")) };
};
const result = oftenWide(choiceLimit(["mixed"], "any"), "any");
const rules = {
  bottom: inList(oftenWide(rangeLimit(2, 20), WIDE.bottom)), whole: inList(oftenWide(rangeLimit(1, 12), WIDE.whole)),
  left: operand(), right: operand(),
  cancel: {
    ...oftenWide(choiceLimit(["only"], "allowed"), "allowed"),
    allows: (value: unknown, limit: unknown) => limit === "allowed" || (typeof value === "number" && value > 0),
  },
  result: {
    ...result, allows: (value: unknown, limit: unknown) => limit === "any" || value === true,
  },
};

interface Part { whole: number; top: number; bottom: number }
function readPart(part: string): Part | null {
  const found = /^(?:([1-9]\d*) )?([1-9]\d*)\/([1-9]\d*)$/.exec(part);
  if (found) {
    const [whole, top, bottom] = [Number(found[1] ?? 0), Number(found[2]), Number(found[3])];
    return whole <= 12 && top < bottom && bottom <= 20 && isLowest(top, bottom) ? { whole, top, bottom } : null;
  }
  return /^[1-9]\d*$/.test(part) && Number(part) <= 12 ? { whole: Number(part), top: 0, bottom: 1 } : null;
}
const kind = ({ whole, top }: Part) => top === 0 ? "whole" : whole === 0 ? "fraction" : "mixed";
const text = ({ whole, top, bottom }: Part) => !top ? String(whole) : `${whole ? `${whole} ` : ""}${top}/${bottom}`;
const numerator = (p: Part) => p.whole * p.bottom + p.top;
const width = ({ whole, top, bottom }: Part) => (whole > 0 ? String(whole).length + 1 : 0) + (top > 0 ? String(bottom).length + 1 : 0);

function read(rows: Rows) {
  const expression = expressionIn(rows)?.replaceAll("⁄", "/").trim() ?? "";
  const terms = expression.split(/ *÷ */);
  if (terms.length !== 2) return null;
  const [l, r] = terms.map(readPart);
  const exact = evaluate(expression);
  if (!l || !r || !exact || !(l.top || r.top)) return null;
  const answer = simplest(exact);
  if (answer === null) return null;
  const a = BigInt(numerator(l)), b = BigInt(numerator(r)), c = BigInt(l.bottom), d = BigInt(r.bottom);
  const [firstTop, secondBottom] = lowest([a, b]), [secondTop, firstBottom] = lowest([d, c]);
  const before = terms.join(" ÷ ");
  const improper = `${a}/${c} ÷ ${b}/${d}`;
  const reciprocal = `${a}/${c} × ${d}/${b}`;
  const cancelled = `${firstTop}/${firstBottom} × ${secondTop}/${secondBottom}`;
  const product = `${firstTop * secondTop}/${firstBottom * secondBottom}`;
  const lines: string[] = [];
  if (before !== improper) lines.push(`${before} = ${improper}`);
  lines.push(`${improper} = ${reciprocal}`);
  if (reciprocal !== cancelled) lines.push(`${reciprocal} = ${cancelled}`);
  lines.push(`${cancelled} = ${product}`);
  if (product !== answer) lines.push(`${product} = ${answer}`);
  lines.push(answer);
  return {
    features: {
      bottom: [l.bottom, r.bottom].filter(n => n > 1), whole: [l.whole, r.whole].filter(Boolean),
      left: kind(l), right: kind(r), cancel: Number(firstTop !== a) + Number(secondTop !== d),
      result: exact[0] > exact[1] && exact[0] % exact[1] !== BigInt(0),
    },
    widths: { characters: answer.length * 100 + width(l) + width(r) },
    answer: fractionAnswer("fraction", answer), steps: lines.map(said),
  };
}

function* parts(bottom: typeof WIDE.bottom, whole: typeof WIDE.whole) {
  for (let p = whole.min; p <= whole.max; p++) yield { whole: p, top: 0, bottom: 1 };
  for (let d = bottom.min; d <= bottom.max; d++) for (let n = 1; n < d; n++) {
    if (!isLowest(n, d)) continue;
    yield { whole: 0, top: n, bottom: d };
    for (let p = whole.min; p <= whole.max; p++) yield { whole: p, top: n, bottom: d };
  }
}

// This checker finds the divisor by Euclid on the exact integer pair, then measures the printed key's parts.
function divisor(a: number, b: number): number {
  return b ? divisor(b, a % b) : a;
}
const rendered = (a: Part, b: Part) => line(`${text(a)} ÷ ${text(b)}`);
const cache = new WeakMap<Limits, ReturnType<typeof calculate>>();

function calculate(limits: Limits) {
  const all = [...parts(limits.bottom as typeof WIDE.bottom, limits.whole as typeof WIDE.whole)]
    .map(p => ({ ...p, num: numerator(p), width: width(p), kind: kind(p) }));
  const left = all.filter(p => rules.left.allows(p.kind, limits.left));
  const right = all.filter(p => rules.right.allows(p.kind, limits.right));
  let count = 0, low = Infinity, high = -1, maximum = -1;
  let easiest: Rows = [], hardest: Rows = [], widest: Rows = [];
  for (const a of left) for (const b of right) {
    if (!(a.top || b.top)) continue;
    const cancel = Number(divisor(a.bottom, b.bottom) > 1) + Number(divisor(a.num, b.num) > 1);
    if (!rules.cancel.allows(cancel, limits.cancel)) continue;
    const denominator = a.bottom * b.num, top = a.num * b.bottom;
    const isWhole = top % denominator === 0;
    if (!rules.result.allows(top > denominator && !isWhole, limits.result)) continue;
    count++;
    const rank = (a.whole + b.whole) * 10_000 + cancel * 1000 + a.bottom * b.bottom;
    if (rank < low) { low = rank; easiest = rendered(a, b); }
    if (rank > high) { high = rank; hardest = rendered(a, b); }
    const whole = Math.floor(top / denominator), rest = top % denominator;
    const common = divisor(top, denominator);
    const key = isWhole ? String(whole) : `${whole ? `${whole} ` : ""}${rest / common}/${denominator / common}`;
    const size = key.length * 100 + a.width + b.width;
    if (size > maximum) { maximum = size; widest = rendered(a, b); }
  }
  return { count, easiest, hardest, widest };
}

function space(limits: Limits) {
  const found = cache.get(limits);
  if (found) return found;
  const measured = calculate(limits);
  cache.set(limits, measured);
  return measured;
}

const halves = { ...WIDE, left: "fraction", right: "fraction", bottom: range(2, 2) };

export const fracDivRegistration: ShapeRegistration = {
  id: "frac.div", working: "fractions", limits: rules, read,
  space: {
    count: limits => space(limits).count, easiest: limits => space(limits).easiest,
    hardest: limits => space(limits).hardest, widest: limits => space(limits).widest,
  },
  cases: [
    { name: "mixed dividend, whole or proper divisor", limits: { ...WIDE, left: "mixed", right: "whole-or-fraction", cancel: "only" } },
    { name: "proper or mixed divisor and a mixed quotient", limits: { ...WIDE, right: "fraction-or-mixed", result: "mixed" } },
  ],
  smallSpaces: [{ name: "halves", limits: halves, questions: [line("1/2 ÷ 1/2")] }],
  witnesses: [
    { limit: "bottom", limits: { ...WIDE, bottom: range(2, 5) }, inside: line("1/2 ÷ 1/3"), outside: line("1/2 ÷ 1/6") },
    { limit: "whole", limits: { ...WIDE, whole: range(1, 2) }, inside: line("2 ÷ 1/3"), outside: line("3 ÷ 1/3") },
    { limit: "left", limits: { ...WIDE, left: "mixed" }, inside: line("2 1/2 ÷ 1/3"), outside: line("2 ÷ 1/3") },
    { limit: "right", limits: { ...WIDE, right: "whole" }, inside: line("1/2 ÷ 3"), outside: line("1/2 ÷ 1/3") },
    { limit: "cancel", limits: { ...WIDE, cancel: "only" }, inside: line("2/3 ÷ 2/5"), outside: line("1/2 ÷ 1/3") },
    { limit: "result", limits: { ...WIDE, result: "mixed" }, inside: line("1/2 ÷ 1/3"), outside: line("2 ÷ 1/3") },
  ],
  harder: [{ name: "mixed dividend with post-flip cancellation", easier: line("1/2 ÷ 1/3"), harder: line("2 1/2 ÷ 2 1/2") }],
  examples: [
    { name: "flip only the mixed divisor", rows: line("1/2 ÷ 1 1/4"), answer: fractionAnswer("fraction", "2/5"),
      steps: ["1/2 ÷ 1 1/4 = 1/2 ÷ 5/4", "1/2 ÷ 5/4 = 1/2 × 4/5", "1/2 × 4/5 = 1/1 × 2/5", "1/1 × 2/5 = 2/5", "2/5"].map(said) },
    { name: "proper divisors are ordered", rows: line("1/2 ÷ 1/3"), answer: fractionAnswer("fraction", "1 1/2"),
      steps: ["1/2 ÷ 1/3 = 1/2 × 3/1", "1/2 × 3/1 = 3/2", "3/2 = 1 1/2", "1 1/2"].map(said) },
  ],
  refusedLimits: [
    { name: "mixed quotient for two halves", raw: { ...halves, result: "mixed" }, problem: "no question meets these limits" },
    { name: "cancellation when dividing mixed quarters by two",
      raw: { ...WIDE, bottom: range(4, 4), whole: range(2, 2), left: "mixed", right: "whole", cancel: "only" },
      problem: "no question meets these limits" },
  ],
  refusedRows: [
    { name: "operand outside lowest terms", rows: line("4 3/9 ÷ 2") },
    { name: "multiplying", rows: line("1/3 × 2/3") },
    { name: "whole operands alone", rows: line("4 ÷ 1") },
    { name: "zero divisor", rows: line("1/3 ÷ 0/4") },
    { name: "improper divisor", rows: line("1/4 ÷ 7/4") },
  ],
};
