import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

type Fact = readonly [prompt: string, line: string, roots: string];
const sign = (number: number) => number < 0 ? String(number) : "+" + number;
function facts(n: number): Record<string, Fact> {
  const next = n + 1;
  const odd = 2 * n + 1;
  const cross = n * next;
  const square = n ** 2;
  const shift = n * (n + 2);
  const expanded = 2 * n + 8;
  const scaled = 3 * square;
  const recast = (n - 1) * (n + 3);
  const negativeX = (coefficient: number) => coefficient === 1 ? "-x" : `-${coefficient}x`;
  const rearrangedFactor = n === 1 ? "x" : `(x-${n - 1})`;
  return {
    nonmonic: [
      `2x^2${negativeX(odd - 2)}-${odd}=0, x`,
      `2x^2${negativeX(odd - 2)}-${odd} = (x+1)(2x-${odd})`,
      `-1, ${odd}/2`,
    ],
    square: [
      `x^2+${n + n}x+${square}=0, x`,
      `x^2+${n + n}x+${square} = (x+${n})(x+${n})`,
      String(-n),
    ],
    "mixed-signs": [`x^2+x-${cross}=0, x`, `x^2+x-${cross} = (x+${next})(x-${n})`, `-${next}, ${n}`],
    "zero-constant": [`x^2${negativeX(n)}=0, x`, `x^2${negativeX(n)} = x(x-${n})`, `0, ${n}`],
    "move-terms": [`x^2=2x+${shift}, x`, `x^2-2x-${shift} = (x+${n})(x-${n + 2})`, `-${n}, ${n + 2}`],
    expand: [
      `(x+${next})(x-1)=${expanded}, x`,
      `x^2+${n === 1 ? "" : n}x-${3 * (n + 3)} = (x+${n + 3})(x-3)`,
      `-${n + 3}, 3`,
    ],
    "common-factor": [
      `3x^2-${9 * n}x+${2 * scaled}=0, x`,
      `3x^2-${9 * n}x+${2 * scaled} = 3(x-${n})(x-${2 * n})`,
      `${n}, ${2 * n}`,
    ],
    rearrange: [
      `(x-${n})^2=2x${sign(3 - n - n)}, x`,
      `x^2-${2 * next}x${recast ? "+" + recast : ""} = ${rearrangedFactor}(x-${n + 3})`,
      `${n - 1}, ${n + 3}`,
    ],
  };
}
const modes = Object.keys(facts(1));
const limits = { mode: "any", size: { min: 1, max: 8 } };
function entry(mode: string, size: number, [text, work, value]: Fact) {
  const answer: Answer = { parts: [{ name: "answer", kind: "quadratic-solutions", value }] };
  return {
    text,
    answer,
    steps: [said(work), said(value)],
    features: { mode, size },
    widths: { characters: text.length },
  };
}
const entries = Array.from({ length: 8 }, (_, i) => Object.entries(facts(i + 1)).map(
  ([mode, fact]) => entry(mode, i + 1, fact),
)).flat();
const byPrompt = new Map(entries.map((row) => [row.text, row]));
const rows = (mode: string, size: number) => line(facts(size)[mode][0]);
const example = entry("nonmonic", 2, facts(2).nonmonic);

export const quadraticFactorFacts: ShapeRegistration = {
  id: "quadratic.factor",
  working: "quadratic-factor",
  limits: { mode: choiceLimit(modes, "any"), size: rangeLimit(1, 8) },
  space: entries.map((row) => line(row.text)),
  read: (printed) => byPrompt.get(expressionIn(printed) ?? "") ?? null,
  cases: [{ name: "eight ways to factor", limits }],
  smallSpaces: [{
    name: "successive repeated roots",
    limits: { mode: "square", size: { min: 2, max: 3 } },
    questions: [rows("square", 2), rows("square", 3)],
  }],
  examples: [{ name: "nonmonic factorization", rows: line(example.text), answer: example.answer, steps: example.steps }],
  harder: [{ name: "rearrange before factoring", easier: rows("zero-constant", 1), harder: rows("rearrange", 1) }],
  witnesses: [
    { limit: "mode", limits: { ...limits, mode: "square" }, inside: rows("square", 1), outside: rows("expand", 1) },
    { limit: "size", limits: { ...limits, size: { min: 2, max: 3 } }, inside: rows("square", 2), outside: rows("square", 1) },
  ],
  refusedRows: [{ name: "no real roots", rows: line("x^2+1=0, x") }],
  refusedLimits: [{
    name: "zero size",
    raw: { ...limits, size: { min: 0, max: 2 } },
    problem: "size must be from 1 to 8",
  }],
};
