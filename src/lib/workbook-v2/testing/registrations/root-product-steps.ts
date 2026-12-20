import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const modes = ["outside", "unlike", "outside-alternate", "unlike-alternate"] as const;
type Mode = typeof modes[number];
const range = (min: number, max = min) => ({ min, max });
const limits = { mode: "any", scale: range(2, 8) };
function fact(mode: Mode, scale: number) {
  const n = scale, alternate = mode === "outside-alternate" || mode === "unlike-alternate";
  const [a, b] = alternate ? [5, 2] : [2, 3];
  const coefficient = alternate ? 3 : 2;
  const left = a * n * n, right = b * (n + 1) * (n + 1);
  const singular = mode === "outside" || mode === "outside-alternate";
  const text = singular ? `${coefficient} √(${left})` : `√(${left}) × √(${right})`;
  const value = singular ? `${coefficient * n}sqrt(${a})` : `${n * n + n}sqrt(${a * b})`;
  const answer: Answer = { parts: [{ name: "answer", kind: "finished-root", value }] };
  return { text, answer, features: { mode, scale }, widths: { characters: value.length },
    steps: [said(singular ? `${coefficient} × ${n}sqrt(${a})` : `${n}sqrt(${a}) × ${n + 1}sqrt(${b})`), said(value)] };
}

const entries = modes.flatMap(mode => Array.from({ length: 7 }, (_, i) => fact(mode, i + 2)));
const example = fact("unlike", 2);
export const productStepsFacts: ShapeRegistration = {
  id: "root.product-steps", working: "additive-surds",
  limits: { mode: choiceLimit(modes, "any"), scale: rangeLimit(2, 8) },
  space: entries.map(entry => line(entry.text)),
  read: rows => entries.find(entry => entry.text === expressionIn(rows)) ?? null,
  cases: [{ name: "simplify roots before multiplying", limits }],
  smallSpaces: [{ name: "consecutive outside coefficients", limits: { mode: "outside", scale: range(2, 3) },
    questions: [line(fact("outside", 2).text), line(fact("outside", 3).text)] }],
  witnesses: [
    { limit: "mode", limits: { ...limits, mode: "unlike" }, inside: line(example.text), outside: line(fact("outside", 2).text) },
    { limit: "scale", limits: { ...limits, scale: range(2, 4) }, inside: line(example.text), outside: line(fact("unlike", 8).text) },
  ],
  harder: [{ name: "simplify two unlike radicals", easier: line(fact("outside", 2).text), harder: line(example.text) }],
  examples: [{ name: "two roots with distinct square-free parts", rows: line(example.text), answer: example.answer, steps: example.steps }],
  refusedRows: [{ name: "perfect square inside", rows: line("2 √(9)") }],
  refusedLimits: [{ name: "scale outside the pool", raw: { ...limits, scale: range(9) }, problem: "scale must be from 2 to 8" }],
};
