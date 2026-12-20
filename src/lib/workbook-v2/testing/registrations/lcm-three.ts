import fc from "fast-check";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, oftenWide, rangeLimit, wholeAnswer, type ShapeRegistration } from "../shape-registration";

const numbers = { min: 2, max: 36 };
const multiple = { min: 4, max: 999 };
const all = { numbers, multiple, form: "any" };
const rows = (a: number, b: number, c: number) => line(`LCM(${a},${b},${c})`);
const integers = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
const firstMultiple = (largest: number, divides: (n: number) => boolean) => {
  for (let n = largest; n <= 999; n += largest) if (divides(n)) return n;
  return null;
};

const share = (a: number, b: number) => integers(2, Math.min(a, b)).some(n => a % n === 0 && b % n === 0);

function read(printed: readonly string[]) {
  const text = expressionIn(printed) ?? "";
  const found = /^LCM\(([1-9]\d?),([1-9]\d?),([1-9]\d?)\)$/.exec(text);
  if (!found) return null;
  const [a, b, c] = found.slice(1).map(Number);
  if (a < 2 || a >= b || b >= c || c > 36) return null;
  const result = firstMultiple(c, n => n % a === 0 && n % b === 0);
  if (!result) return null;
  let form: string;
  if (result === c) {
    form = b % a === 0 && c % b === 0 ? "nested" : "given-multiple";
  } else if (integers(2, a).some(n => [a, b, c].every(value => value % n === 0))) {
    form = "shared-factor";
  } else if (Number(share(a, b)) + Number(share(a, c)) + Number(share(b, c)) === 1) {
    form = "coprime-third";
  } else {
    return null;
  }
  const pair = firstMultiple(b, n => n % a === 0)!;
  return {
    answer: wholeAnswer(String(result)),
    features: { numbers: [a, b, c], multiple: result, form },
    widths: { characters: text.length * 10 + String(result).length },
    steps: [`${a} ÷ ${a * b / pair} × ${b} = ${pair}`, `${pair} ÷ ${pair * c / result} × ${c} = ${result}`, String(result)].map(said),
  };
}

const allRows = integers(2, 34).flatMap(a => integers(a + 1, 35).flatMap(b =>
  integers(b + 1, 36).map(c => rows(a, b, c)),
));
const nested = rows(2, 4, 8), given = rows(2, 3, 6), shared = rows(4, 6, 10), coprime = rows(3, 5, 6);
const numberLimit = rangeLimit(2, 36);
const numberRanges = fc.oneof(
  numberLimit.values,
  fc.tuple(fc.integer({ min: 2, max: 9 }), fc.integer({ min: 18, max: 36 })).map(([min, max]) => ({ min, max })),
);

const formLimit = choiceLimit(["nested", "given-multiple", "shared-factor", "coprime-third", "any"], "all");

export const lcmThreeFacts: ShapeRegistration = {
  id: "lcm.three",
  working: "lines",
  limits: {
    numbers: { ...numberLimit, values: numberRanges, allows: (feature, limit) => Array.isArray(feature) && feature.length === 3 && feature.every(n => numberLimit.allows(n, limit)) },
    multiple: oftenWide(rangeLimit(4, 999), multiple),
    form: { ...formLimit, allows(feature, limit) {
      if (limit === "any") return feature === "nested" || feature === "shared-factor" || feature === "coprime-third";
      if (limit === "given-multiple" && feature === "nested") return true;
      return formLimit.allows(feature, limit);
    } },
  },
  read,
  space: allRows.filter(row => read(row) !== null),
  cases: [{ name: "all legacy forms", limits: all },
    { name: "one given input is already the multiple", limits: { ...all, form: "given-multiple" } }],
  smallSpaces: [{ name: "strict divisibility chain up to eight", limits: { ...all, numbers: { min: 2, max: 8 }, form: "nested" }, questions: [nested] },
    { name: "both smaller inputs divide six", limits: { ...all, numbers: { min: 2, max: 6 }, form: "given-multiple" }, questions: [given] }],
  witnesses: [
    { limit: "numbers", limits: { ...all, numbers: { min: 2, max: 8 } }, inside: nested, outside: shared },
    { limit: "multiple", limits: { ...all, multiple: { min: 4, max: 10 } }, inside: nested, outside: shared },
    { limit: "form", limits: { ...all, form: "nested" }, inside: nested, outside: shared },
  ],
  harder: [{ name: "one coprime input", easier: nested, harder: coprime }],
  examples: [
    { name: "strict chain", rows: nested, answer: wholeAnswer("8"), steps: ["2 ÷ 2 × 4 = 4", "4 ÷ 4 × 8 = 8", "8"].map(said) },
    { name: "one given multiple", rows: given, answer: wholeAnswer("6"), steps: ["2 ÷ 1 × 3 = 6", "6 ÷ 6 × 6 = 6", "6"].map(said) },
    { name: "shared factor", rows: shared, answer: wholeAnswer("60"), steps: ["4 ÷ 2 × 6 = 12", "12 ÷ 2 × 10 = 60", "60"].map(said) },
    { name: "independent middle input", rows: coprime, answer: wholeAnswer("30"), steps: ["3 ÷ 1 × 5 = 15", "15 ÷ 3 × 6 = 30", "30"].map(said) },
  ],
  refusedLimits: [{ name: "fewer than three inputs", raw: { ...all, numbers: { min: 4, max: 5 } }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "repeated input", rows: rows(2, 2, 8) },
    { name: "out of order", rows: rows(8, 4, 2) },
    { name: "all inputs pairwise coprime", rows: rows(2, 5, 7) },
    { name: "over the answer bound", rows: rows(5, 32, 34) },
  ],
};
