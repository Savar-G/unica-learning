import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const limits = { radicand: { min: 2, max: 15 }, addend: { min: 1, max: 15 } };
const rows = (r: number, p: number, q: number): Rows => line(`(√(${r}) + ${p}) (√(${r}) + ${q})`);

function read(input: Rows) {
  const printed = expressionIn(input) ?? "";
  const factors = [...printed.matchAll(/\(√\(([1-9]\d?)\) \+ ([1-9]\d?)\)/g)];
  if (factors.length !== 2 || factors.map(factor => factor[0]).join(" ") !== printed) return null;
  const [[, r, p], [, s, q]] = factors;
  const radicand = Number(r), left = Number(p), right = Number(q);
  if (r !== s || radicand < 2 || radicand > 15 || radicand % 4 === 0 || radicand % 9 === 0 || left >= right || right > 15) return null;
  const radical = (n: number) => `${n === 1 ? "" : n}sqrt(${r})`;
  const products = [radicand, right, left, left * right];
  const value = `${products[0] + products[3]}+${radical(products[1] + products[2])}`;
  if (value.length > 11) return null;
  return {
    answer: { parts: [{ name: "answer", kind: "finished-root" as const, value }] },
    features: { radicand, addend: [left, right] },
    widths: { answer: value.length, prompt: printed.length },
    steps: [said(`${products[0]} + ${radical(products[1])} + ${radical(products[2])} + ${products[3]}`), said(value)],
  };
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
const example = rows(3, 1, 2);
const worked = read(example)!;
const addendLimit = rangeLimit(1, 15);
export const expandRadicalBinomialFacts: ShapeRegistration = {
  id: "root.expand-binomial",
  working: "additive-surds",
  limits: {
    radicand: rangeLimit(2, 15),
    addend: { ...addendLimit, allows: (feature, limit) => Array.isArray(feature) && feature.every(value => addendLimit.allows(value, limit)) },
  },
  read,
  space: range(2, 15).flatMap(r => range(1, 14).flatMap(p => range(p + 1, 15).map(q => rows(r, p, q)))).filter(input => read(input) !== null),
  cases: [{ name: "two binomials with the same root", limits }],
  smallSpaces: [{
    name: "one pair of addends at two adjacent radicands",
    limits: { radicand: { min: 2, max: 3 }, addend: { min: 1, max: 2 } },
    questions: [rows(2, 1, 2), example],
  }],
  witnesses: [
    { limit: "radicand", limits: { ...limits, radicand: { min: 3, max: 3 } }, inside: example, outside: rows(2, 1, 2) },
    { limit: "addend", limits: { ...limits, addend: { min: 1, max: 2 } }, inside: example, outside: rows(3, 1, 3) },
  ],
  harder: [{ name: "larger product of constants", easier: example, harder: rows(3, 2, 4) }],
  examples: [{ name: "expand all four products before collecting", rows: example, answer: worked.answer, steps: worked.steps }],
  refusedLimits: [
    { name: "perfect-square range", raw: { ...limits, radicand: { min: 4, max: 4 } }, problem: "no question meets these limits" },
    { name: "a single addend", raw: { ...limits, addend: { min: 3, max: 3 } }, problem: "no question meets these limits" },
  ],
  refusedRows: [
    { name: "two different radicands", rows: line("(√(3) + 1) (√(5) + 2)") },
    { name: "one factor outside a sum", rows: line("√(3) (√(3) + 2)") },
    { name: "repeated addend", rows: rows(3, 2, 2) },
    { name: "reversed addends", rows: rows(3, 2, 1) },
    { name: "perfect-square radicand", rows: rows(4, 1, 2) },
    { name: "answer exceeds the original box budget", rows: rows(13, 12, 15) },
  ],
};
