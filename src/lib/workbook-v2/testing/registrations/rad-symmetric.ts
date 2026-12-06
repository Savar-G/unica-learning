import type { Answer } from "../../contract";
import { expressionIn, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

// x = p + √q and y = p − √q (printed x,y=p+/-sqrt(q) to fit the line), then an expression of x and y that the sum 2p and the product p² − q give with no roots left.
// Every printed question is read again from its text and worked with real numbers; the exact value is the nearest fraction
// with the product as its denominator. Only whole answers are listed: there is no signed fraction answer yet.
const kinds = [
  ["squares", "x^2+y^2"], ["squares", "(x-y)^2"], ["squares", "x^2y+xy^2"],
  ["reciprocals", "1/x+1/y"], ["reciprocals", "x/y+y/x"], ["reciprocals", "x^3+y^3"],
] as const;
const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
const text = (p: number, q: number, expression: string) => `x,y=${p}+/-sqrt(${q}): ${expression}`;

function worked(p: number, q: number, index: number) {
  const [x, y] = [p + Math.sqrt(q), p - Math.sqrt(q)];
  const number = [x * x + y * y, (x - y) ** 2, x * x * y + x * y * y, 1 / x + 1 / y, x / y + y / x, x ** 3 + y ** 3][index];
  // The denominator is the product for the two expressions over it, and 1 for the others.
  const over = index === 3 || index === 4 ? p * p - q : 1;
  const top = Math.round(number * over), divisor = gcd(top, over) * (over < 0 ? -1 : 1);
  return over / divisor === 1 ? String(top / divisor) : null;
}

const entries = new Map<string, { p: number; q: number; family: string; index: number; text: string }>();
for (let p = 1; p <= 7; p++) for (let q = 2; q <= 15; q++) {
  if (Number.isInteger(Math.sqrt(q))) continue;
  for (const [index, [family, expression]] of kinds.entries()) if (worked(p, q, index) !== null) entries.set(text(p, q, expression) + "=□", { p, q, family, index, text: text(p, q, expression) });
}
const rows = (p: number, q: number, index: number): Rows => [text(p, q, kinds[index][1]) + "=□"];

function read(found: Rows) {
  const entry = entries.get(found.length === 1 ? found[0] : "");
  if (!entry || expressionIn(found) !== entry.text) return null;
  const { p, q, index } = entry;
  const [sum, product] = [2 * p, p * p - q], value = worked(p, q, index)!;
  const answer: Answer = { parts: [{ name: "answer", kind: "signed-number", value }] };
  const wrapped = (n: number) => (n < 0 ? `(${n})` : String(n));
  const last = [
    `${sum} × ${sum} - 2 × ${wrapped(product)} = ${value}`,
    `${sum} × ${sum} - 4 × ${wrapped(product)} = ${value}`,
    `${wrapped(product)} × ${sum} = ${value}`,
    `${sum} ÷ ${wrapped(product)} = ${value}`,
    `(${sum} × ${sum} - 2 × ${wrapped(product)}) ÷ ${wrapped(product)} = ${value}`,
    `${sum} × ${sum} × ${sum} - 3 × ${wrapped(product)} × ${sum} = ${value}`,
  ][index];
  return {
    answer, features: { family: entry.family, p, q }, widths: { characters: Math.max(found[0].length - 2, value.length) },
    steps: [`${p} + ${p} = ${sum}`, `${p} × ${p} - ${q} = ${product}`, last, value].map(said),
  };
}
const example = (name: string, p: number, q: number, index: number) => { const found = read(rows(p, q, index))!; return { name, rows: rows(p, q, index), answer: found.answer, steps: found.steps }; };
const all = { family: "any", p: { min: 1, max: 7 }, q: { min: 2, max: 15 } };

export const symmetricRootsFacts: ShapeRegistration = {
  id: "rad.symmetric",
  working: "fractions",
  limits: { family: choiceLimit(["squares", "reciprocals"], "any"), p: rangeLimit(1, 7), q: rangeLimit(2, 15) },
  read,
  space: [...entries.values()].map(({ p, q, index }) => rows(p, q, index)),
  cases: [
    { name: "every family", limits: all },
    { name: "squares of small numbers", limits: { family: "squares", p: { min: 1, max: 6 }, q: { min: 2, max: 11 } } },
    { name: "reciprocals", limits: { family: "reciprocals", p: { min: 2, max: 7 }, q: { min: 2, max: 15 } } },
  ],
  smallSpaces: [{
    name: "squares of one plus and minus root two",
    limits: { family: "squares", p: { min: 1, max: 1 }, q: { min: 2, max: 2 } },
    questions: [0, 1, 2].map(index => rows(1, 2, index)),
  }],
  witnesses: [
    { limit: "family", limits: { ...all, family: "squares" }, inside: rows(2, 3, 0), outside: rows(2, 3, 3) },
    { limit: "p", limits: { ...all, p: { min: 2, max: 4 } }, inside: rows(3, 5, 1), outside: rows(6, 5, 1) },
    { limit: "q", limits: { ...all, q: { min: 2, max: 6 } }, inside: rows(3, 5, 1), outside: rows(3, 11, 1) },
  ],
  harder: [{ name: "reciprocals after squares", easier: rows(2, 3, 0), harder: rows(5, 13, 5) }],
  examples: [
    example("a sum of squares", 2, 3, 0),
    example("a reciprocal sum", 3, 7, 3),
    example("a sum of cubes", 4, 7, 5),
  ],
  refusedLimits: [{ name: "a p of zero", raw: { ...all, p: { min: 0, max: 3 } }, problem: "p must be from 1 to 7" }],
  refusedRows: [
    { name: "a perfect square under the root", rows: [`x,y=2+/-sqrt(4): x^2+y^2=□`] },
    { name: "x and y written apart", rows: [`x=2+sqrt(3), y=2-sqrt(3): x^2+y^2=□`] },
    { name: "an expression that is not asked", rows: [`x,y=2+/-sqrt(3): x^2-y^2=□`] },
  ],
};
