import { expressionIn, fractionAnswer, line as printedLine, lowest, said } from "./fraction-facts";
import { choiceLimit, oftenWide, rangeLimit, setLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "./shape-registration";

const line = (value: string): Rows => printedLine(value.replaceAll("/", "⁄"));
const range = (min: number, max: number) => ({ min, max });
const span = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const WIDE = { top: range(1, 398), bottom: range(2, 399), factors: span(1, 199), lastDigits: span(0, 9), unit: "allowed" };
const digits = oftenWide(setLimit(0, 9), WIDE.lastDigits);
const unit = choiceLimit(["only"], "allowed");
const inDigits: LimitRule = {
  ...digits, allows: (actual, limit) => Array.isArray(actual) && actual.every(digit => digits.allows(digit, limit)),
};
const rules = {
  top: oftenWide(rangeLimit(1, 398), WIDE.top), bottom: oftenWide(rangeLimit(2, 399), WIDE.bottom),
  factors: oftenWide(setLimit(1, 199), WIDE.factors), lastDigits: inDigits,
  unit: { ...unit, allows: (actual: unknown, limit: unknown) => limit === "allowed" || actual === true, bad: [...unit.bad, "never"] },
};

function facts(top: number, bottom: number) {
  const [n, d] = lowest([BigInt(top), BigInt(bottom)]).map(Number);
  return { top, bottom, factor: bottom / d, n, d, lastDigits: [top % 10, bottom % 10] };
}
type Fact = ReturnType<typeof facts>;

function reducedSteps({ top, bottom, factor, n, d }: Fact, once: boolean): string[] {
  const value = `${n}/${d}`;
  if (once) return [`${top} ÷ ${factor} = ${n}`, `${bottom} ÷ ${factor} = ${d}`, `${top}/${bottom} = ${value}`, value];
  if (factor === 1) return [`${value} = ${value}`, value];
  const lines: string[] = [];
  let a = top, b = bottom;
  for (let f = 2; a !== n; f++) {
    while (a % f === 0 && b % f === 0) {
      lines.push(`${a}/${b} = ${a / f}/${b / f}`);
      a /= f;
      b /= f;
    }
  }
  return [...lines, value];
}

const rowsOf = ({ top, bottom }: Fact) => line(`${top}/${bottom}`);
const width = ({ top, bottom, n, d }: Fact) => `${top}/${bottom}`.length * 100 + `${n}/${d}`.length;
let table: Fact[][] | undefined;
const cache = new WeakMap<Limits, ReturnType<typeof calculate>>();
function calculate(limits: Limits) {
  table ??= span(2, 399).map(bottom => span(1, bottom - 1).map(top => facts(top, bottom)));
  const tops = limits.top as typeof WIDE.top, bottoms = limits.bottom as typeof WIDE.bottom;
  const factors = new Set(limits.factors as number[]), digits = new Set(limits.lastDigits as number[]);
  let count = 0, easy = Infinity, hard = -1, wide = -1;
  let easiest: Rows = [], hardest: Rows = [], widest: Rows = [];
  for (let bottom = bottoms.min; bottom <= bottoms.max; bottom++) {
    if (!digits.has(bottom % 10)) continue;
    for (let top = tops.min; top < bottom && top <= tops.max; top++) {
      const q = table[bottom - 2][top - 1];
      if (!factors.has(q.factor) || !digits.has(top % 10) || (limits.unit === "only" && q.n !== 1)) continue;
      count++;
      const score = q.factor * 1000 + bottom;
      const size = width(q);
      if (score < easy) { easy = score; easiest = rowsOf(q); }
      if (score > hard) { hard = score; hardest = rowsOf(q); }
      if (size > wide) { wide = size; widest = rowsOf(q); }
    }
  }
  return { count, easiest, hardest, widest };
}

function measure(limits: Limits) {
  const known = cache.get(limits);
  if (known) return known;
  const found = calculate(limits);
  cache.set(limits, found);
  return found;
}

export function selectedReductionRegistration(id: string, once: boolean): ShapeRegistration {
  return {
    id, working: "fractions", limits: rules,
    read(rows) {
      const expression = expressionIn(rows);
      const found = /^([1-9]\d{0,2})[/⁄]([1-9]\d{0,2})$/.exec(expression ?? "");
      if (!found) return null;
      const [top, bottom] = found.slice(1).map(Number);
      if (bottom > 399 || top >= bottom) return null;
      const q = facts(top, bottom);
      return { answer: fractionAnswer("fraction", `${q.n}/${q.d}`),
        features: { top, bottom, factors: q.factor, lastDigits: q.lastDigits, unit: q.n === 1 },
        widths: { size: width(q) }, steps: reducedSteps(q, once).map(said) };
    },
    space: {
      count: limits => measure(limits).count, easiest: limits => measure(limits).easiest,
      hardest: limits => measure(limits).hardest, widest: limits => measure(limits).widest,
    },
    cases: [
      { name: "two- and three-digit denominators", limits: WIDE },
      { name: "a sparse factor and digit set", limits: { ...WIDE, factors: [5, 10, 25], lastDigits: [0, 5] } },
    ],
    smallSpaces: [{
      name: "already in lowest terms", limits: { ...WIDE, top: range(1, 2), bottom: range(2, 3) },
      questions: ["1/2", "1/3", "2/3"].map(line),
    }],
    witnesses: [
      { limit: "top", limits: { ...WIDE, top: range(3, 4) }, inside: line("4/8"), outside: line("2/8") },
      { limit: "bottom", limits: { ...WIDE, bottom: range(6, 8) }, inside: line("2/8"), outside: line("2/10") },
      { limit: "factors", limits: { ...WIDE, factors: [2, 4] }, inside: line("8/12"), outside: line("6/9") },
      { limit: "lastDigits", limits: { ...WIDE, lastDigits: [0, 5] }, inside: line("15/20"), outside: line("14/20") },
      { limit: "unit", limits: { ...WIDE, unit: "only" }, inside: line("3/9"), outside: line("6/9") },
    ],
    harder: [{ name: "larger common factor", easier: line("3/10"), harder: line("75/175") }],
    examples: [
      { name: "reduce by 25 beyond denominator 100", rows: line("75/175"), answer: fractionAnswer("fraction", "3/7"),
        steps: (once ? ["75 ÷ 25 = 3", "175 ÷ 25 = 7", "75/175 = 3/7", "3/7"]
          : ["75/175 = 15/35", "15/35 = 3/7", "3/7"]).map(said) },
      { name: "already simplest", rows: line("1/7"), answer: fractionAnswer("fraction", "1/7"),
        steps: (once ? ["1 ÷ 1 = 1", "7 ÷ 1 = 7", "1/7 = 1/7", "1/7"] : ["1/7 = 1/7", "1/7"]).map(said) },
    ],
    refusedLimits: [{ name: "no allowed ending", raw: { ...WIDE, bottom: range(2, 9), lastDigits: [0] }, problem: "no question meets these limits" }],
    refusedRows: [
      { name: "improper fraction", rows: line("25/24") },
      { name: "whole as a fraction", rows: line("12/12") },
      { name: "oversized denominator", rows: line("200/400") },
      { name: "zero numerator", rows: line("0/12") },
    ],
  };
}
