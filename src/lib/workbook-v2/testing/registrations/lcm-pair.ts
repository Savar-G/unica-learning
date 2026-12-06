import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, wholeAnswer, type Rows, type ShapeRegistration } from "../shape-registration";

const numbers = { min: 2, max: 20 };
const WIDE = { numbers, form: "any" };
const integerRange = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
const rows = (a: number, b: number): Rows => line(`LCM(${a},${b})`);

function read(printed: Rows) {
  const text = expressionIn(printed) ?? "";
  const items = /^LCM\(([1-9]\d?), *([1-9]\d?)\)$/.exec(text);
  if (!items) return null;
  const a = Number(items[1]), b = Number(items[2]);
  if (a < 2 || b > 20 || a >= b) return null;
  const answer = integerRange(b, a * b).find(n => n % a === 0 && n % b === 0);
  if (answer === undefined) return null;
  const count = answer / b;
  const form = count === 1 ? "nested" : answer < a * b ? "shared-factor" : "coprime";
  return {
    answer: wholeAnswer(String(answer)), features: { numbers: [a, b], form },
    steps: [...integerRange(1, count).map(i => `${b} × ${i} = ${b * i}`), String(answer)].map(said),
    widths: { characters: text.length * 10 + String(answer).length },
  };
}

const range = rangeLimit(2, 20);
const form = choiceLimit(["nested", "shared-factor", "coprime"], "any");
const next = choiceLimit(["nested", "shared-factor"], "any");
const nested = rows(3, 6), shared = rows(4, 6), coprime = rows(5, 6);

export const lcmPairRegistration: ShapeRegistration = {
  id: "lcm.pair", working: "lines",
  limits: {
    numbers: { ...range, allows: (feature, limit) => Array.isArray(feature) && feature.every(n => range.allows(n, limit)) },
    form: { ...next, allows: (actual, limit) => form.allows(actual, limit) || (actual === "nested" && limit === "shared-factor"),
      bad: [...next.bad, "coprime"] },
  },
  read,
  space: integerRange(2, 19).flatMap(a => integerRange(a + 1, 20).map(b => rows(a, b))),
  cases: [
    { name: "all distinct pairs", limits: WIDE },
    { name: "pairs that share a factor", limits: { ...WIDE, form: "shared-factor" } },
  ],
  smallSpaces: [
    { name: "shared factors up to four", limits: { ...WIDE, numbers: { min: 2, max: 4 }, form: "shared-factor" }, questions: [rows(2, 4)] },
  ],
  witnesses: [
    { limit: "numbers", limits: { ...WIDE, numbers: { min: 2, max: 6 } }, inside: nested, outside: rows(3, 7) },
    { limit: "form", limits: { ...WIDE, form: "nested" }, inside: nested, outside: shared },
    { limit: "form", limits: { ...WIDE, form: "shared-factor" }, inside: shared, outside: coprime },
  ],
  harder: [{ name: "more multiples to check", easier: nested, harder: coprime }],
  examples: [
    { name: "the first multiple of six works", rows: nested, answer: wholeAnswer("6"), steps: ["6 × 1 = 6", "6"].map(said) },
    { name: "the second multiple of six works", rows: shared, answer: wholeAnswer("12"), steps: ["6 × 1 = 6", "6 × 2 = 12", "12"].map(said) },
  ],
  refusedLimits: [
    { name: "numbers with no proper multiple in range", raw: { ...WIDE, numbers: { min: 8, max: 11 }, form: "nested" }, problem: "no question meets these limits" },
  ],
  refusedRows: [
    { name: "same inputs", rows: rows(4, 4) },
    { name: "reverse order", rows: rows(6, 3) },
    { name: "below the input range", rows: rows(1, 5) },
    { name: "more than two numbers", rows: line("LCM(2,4,8)") },
  ],
};
