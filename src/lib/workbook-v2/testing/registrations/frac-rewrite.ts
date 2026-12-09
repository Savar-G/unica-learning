import fc from "fast-check";
import { r } from "../division-facts";
import { said } from "../fraction-facts";
import { choiceLimit, oftenWide, rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const bottom = rangeLimit(2, 20);
const target = rangeLimit(2, 380);
const mode = choiceLimit(["one", "pair"], "any");
const row = (denominator: number, ...operands: string[]): Rows => operands.map(value => `${value}=□/${denominator}`);
const one = { bottom: r(2, 4), target: r(4, 9), mode: "one" };
const pair = { bottom: r(2, 4), target: r(4, 9), mode: "pair" };
const integers = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const denominators = integers(2, 20);
const inputs = denominators.flatMap(d => integers(1, d - 1).map(n => ({ d, expression: `${n}/${d}` })));
const common = (a: number, b: number) => {
  for (let n = b; n < a * b; n += b) if (n % a === 0) return n;
  return a * b;
};

function read(printed: Rows) {
  if (printed.length < 1 || printed.length > 2) return null;
  const operands = printed.map(s => /^([1-9]\d?)\/([1-9]\d?)=□\/([1-9]\d{0,2})$/.exec(s));
  const [first, second] = operands;
  if (!first || (operands.length === 2 && (!second || second[3] !== first[3]))) return null;
  const denominator = Number(first[3]);
  if (denominator > 380) return null;
  const operandsDenominators = operands.map(match => Number(match?.[2]));
  const numeratorValues = operands.map(match => Number(match?.[1]));
  if (operandsDenominators.some((d, i) => !(d >= 2 && d <= 20 && numeratorValues[i] < d && denominator % d === 0))) return null;
  const [a, b] = operandsDenominators;
  if (b === undefined ? denominator <= a : a === b || denominator !== common(a, b)) return null;
  const parts = numeratorValues.map((n, i) => {
    const top = integers(1, denominator - 1).find(t => t * operandsDenominators[i] === n * denominator)!;
    return { name: `blank-${i + 1}`, kind: "whole-number" as const, value: String(top) };
  });
  return {
    features: { bottom: operandsDenominators, target: denominator, mode: b === undefined ? "one" : "pair" },
    widths: { answer: Math.max(...parts.map(part => part.value.length)) },
    answer: { parts },
    steps: [...printed.flatMap((s, i) => [
      `${numeratorValues[i]} × ${denominator / operandsDenominators[i]} = ${parts[i].value}`,
      `${s.split("=")[0]} = ${parts[i].value}/${denominator}`,
    ]), parts.map(p => p.value).join(", ")].map(said),
  };
}

export const fracRewriteRegistration: ShapeRegistration = {
  id: "frac.rewrite",
  working: "fractions",
  limits: {
    bottom: { ...bottom, allows: (values, limit) => (values as number[]).every(n => bottom.allows(n, limit)) },
    target: oftenWide(target, r(4, 24)),
    mode: { ...mode, values: fc.constantFrom("one", "pair") },
  },
  read,
  space: inputs.flatMap(({ d, expression }) => [
    ...integers(2, Math.floor(380 / d)).map(m => row(d * m, expression)),
    ...inputs.filter(second => second.d !== d).map(second => row(common(d, second.d), expression, second.expression)),
  ]),
  cases: [
    { name: "larger denominator", limits: one },
    { name: "least common denominator", limits: pair },
    { name: "large target", limits: { bottom: r(17, 20), target: r(280, 380), mode: "pair" } },
  ],
  smallSpaces: [{ name: "one half in sixths", limits: { ...one, bottom: r(2, 2), target: r(6, 6) }, questions: [row(6, "1/2")] }],
  witnesses: [
    { limit: "bottom", limits: { ...one, target: r(4, 10) }, inside: row(6, "1/2"), outside: row(10, "1/5") },
    { limit: "target", limits: one, inside: row(6, "1/2"), outside: row(10, "1/2") },
    { limit: "mode", limits: one, inside: row(6, "1/2"), outside: row(6, "1/2", "1/3") },
  ],
  harder: [{ name: "larger target", easier: row(6, "1/2"), harder: row(12, "1/2") }],
  examples: [
    { name: "a fraction over a given denominator", rows: row(8, "1/2"),
      answer: { parts: [{ name: "blank-1", kind: "whole-number", value: "4" }] },
      steps: ["1 × 4 = 4", "1/2 = 4/8", "4"].map(said) },
    { name: "two ordered rewrites", rows: row(6, "1/2", "1/3"),
      answer: { parts: [{ name: "blank-1", kind: "whole-number", value: "3" },
        { name: "blank-2", kind: "whole-number", value: "2" }] },
      steps: ["1 × 3 = 3", "1/2 = 3/6", "1 × 2 = 2", "1/3 = 2/6", "3, 2"].map(said) },
  ],
  refusedLimits: [{ name: "target not divisible by source", raw: { ...one, bottom: r(2, 2), target: r(7, 7) }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "unchanged denominator", rows: row(2, "1/2") },
    { name: "not a common denominator", rows: row(8, "1/2", "1/3") },
    { name: "not the least common denominator", rows: row(12, "1/2", "1/3") },
    { name: "missing answer box", rows: ["1/2=/6"] },
    { name: "different targets on a pair", rows: ["1/2=□/6", "1/3=□/12"] },
  ],
};
