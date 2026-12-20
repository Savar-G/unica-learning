import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const rows = (a: number, b: number): Rows => line(`√(${a}) (√(${b}) + √(${a}))`);
const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);

function read(input: Rows) {
  const text = expressionIn(input) ?? "";
  const roots = [...text.matchAll(/√\(([1-9]\d?)\)/g)].map(match => Number(match[1]));
  if (roots.length !== 3) return null;
  const [factor, other, repeat] = roots;
  if (factor !== repeat || text !== expressionIn(rows(factor, other)) || factor < 2 || factor >= other || other > 14) return null;
  if ([4, 9].includes(factor) || [4, 9].includes(other)) return null;
  const product = factor * other;
  let inside = product, coefficient = 1;
  for (let divisor = 2; divisor * divisor <= inside; divisor++) {
    while (inside % (divisor * divisor) === 0) {
      coefficient *= divisor;
      inside /= divisor * divisor;
    }
  }
  if (inside === 1) return null;
  const value = `${factor}+${coefficient === 1 ? "" : coefficient}sqrt(${inside})`;
  if (value.length > 11) return null;
  return {
    answer: { parts: [{ name: "answer", kind: "finished-root" as const, value }] },
    features: { radicand: [factor, other] },
    widths: { answer: value.length },
    steps: [said(`sqrt(${product}) + ${factor}`), said(value)],
  };
}

const radicandLimit = rangeLimit(2, 14);
const model = rows(2, 6);
const worked = read(model)!;
const prompts = range(2, 13).flatMap(a => range(a + 1, 14).map(b => [a, b] as const))
  .filter(([a, b]) => read(rows(a, b)) !== null);
const validRanges = range(2, 13).flatMap(min => range(min + 1, 14).reverse()
  .filter(max => prompts.some(([a, b]) => min <= a && b <= max))
  .map(max => ({ name: `radicands ${min} to ${max}`, limits: { radicand: { min, max } } })));
export const distributeSurdFacts: ShapeRegistration = {
  id: "root.distribute-surd",
  working: "additive-surds",
  limits: { radicand: { ...radicandLimit, allows: (feature, limit) => Array.isArray(feature) && feature.every(value => radicandLimit.allows(value, limit)) } },
  read,
  space: prompts.map(([a, b]) => rows(a, b)),
  cases: validRanges,
  smallSpaces: [{
    name: "one pair of distinct roots",
    limits: { radicand: { min: 2, max: 3 } },
    questions: [rows(2, 3)],
  }],
  witnesses: [{ limit: "radicand", limits: { radicand: { min: 2, max: 3 } }, inside: rows(2, 3), outside: model }],
  harder: [{ name: "larger product under the radical", easier: rows(2, 3), harder: rows(6, 7) }],
  examples: [{ name: "distribute and simplify the product root", rows: model, answer: worked.answer, steps: worked.steps }],
  refusedLimits: [{ name: "one available radicand", raw: { radicand: { min: 2, max: 2 } }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "radicand outside the authored range", rows: rows(2, 15) },
    { name: "different root in the repeated position", rows: line("√(2) (√(6) + √(3))") },
    { name: "the result has no radical term", rows: rows(2, 8) },
    { name: "perfect-square operand", rows: rows(2, 4) },
    { name: "wrong order within the sum", rows: line("√(2) (√(2) + √(6))") },
    { name: "answer exceeds the original box budget", rows: rows(10, 14) },
  ],
};
