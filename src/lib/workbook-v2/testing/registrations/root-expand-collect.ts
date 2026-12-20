import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max = min) => ({ min, max });
const limits = { radicand: range(2, 15), addend: range(1, 15) };
const rows = (r: number, p: number, q: number, sign: "+" | "−"): Rows => line(`(√(${r}) + ${p}) (√(${r}) + ${q}) ${sign} √(${r})`);
const seq = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
const term = (n: number, base: number) => `${n === 1 ? "" : n}sqrt(${base})`;

function read(input: Rows) {
  const text = expressionIn(input) ?? "";
  const printed = /^\(√\(([1-9]\d?)\) \+ ([1-9]\d?)\) \(√\(\1\) \+ ([1-9]\d?)\) ([+−]) √\(\1\)$/.exec(text);
  if (!printed) return null;
  const radicand = Number(printed[1]), left = Number(printed[2]), right = Number(printed[3]);
  const increase = printed[4] === "+";
  if (radicand < 2 || radicand > 15 || radicand % 4 === 0 || radicand % 9 === 0 || left >= right || right > 15) return null;
  const constant = radicand + left * right;
  const collected = left + right + (increase ? 1 : -1);
  const value = `${constant}+${term(collected, radicand)}`;
  if (value.length > 11 || `${constant}+${term(left + right, radicand)}`.length > 11) return null;
  const answer: Answer = { parts: [{ kind: "finished-root", name: "answer", value }] };
  const work = `${radicand} + ${term(right, radicand)} + ${term(left, radicand)} + ${left * right} ${increase ? "+" : "-"} sqrt(${radicand})`;
  return { answer, features: { radicand, addend: [left, right] }, widths: { answer: value.length }, steps: [said(work), said(value)] };
}
const example = rows(2, 1, 2, "−");
const worked = read(example)!;
const addends = rangeLimit(1, 15);
export const collectRadicalExpansionFacts: ShapeRegistration = {
  id: "root.expand-collect", working: "additive-surds",
  limits: {
    radicand: rangeLimit(2, 15),
    addend: { ...addends, allows: (features, requested) => Array.isArray(features) && features.every(v => addends.allows(v, requested)) },
  },
  space: seq(2, 15).flatMap(r => seq(1, 14).flatMap(p => seq(p + 1, 15).flatMap(q =>
    [rows(r, p, q, "+"), rows(r, p, q, "−")]))).filter(input => read(input) !== null),
  read,
  cases: [{ name: "expand before collecting an extra radical", limits }],
  smallSpaces: [{
    name: "addition and subtraction for one product", limits: { radicand: range(2), addend: range(1, 2) },
    questions: [rows(2, 1, 2, "+"), example],
  }],
  witnesses: [
    { limit: "radicand", limits: { ...limits, radicand: range(2) }, inside: example, outside: rows(3, 1, 2, "−") },
    { limit: "addend", limits: { ...limits, addend: range(1, 2) }, inside: example, outside: rows(2, 1, 3, "−") },
  ],
  harder: [{ name: "larger products", easier: example, harder: rows(5, 2, 3, "+") }],
  examples: [{ name: "collect after expansion and subtraction", rows: example, answer: worked.answer, steps: worked.steps }],
  refusedRows: [{ name: "different extra radicand", rows: line("(√(2) + 1) (√(2) + 2) − √(3)") }],
  refusedLimits: [{ name: "one addend only", raw: { ...limits, addend: range(2) }, problem: "no question meets these limits" }],
};
