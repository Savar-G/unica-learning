import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const all = [
  [1, 6, 2], [2, 12, 4], [3, 18, 6], [4, 24, 8], [5, 30, 10], [6, 36, 12], [7, 42, 14],
] as const;
const wide = { right: { min: 1, max: 7 } };
const prompt = (right: number) => `x/3 + x/6 = ${right}, x`;
function fact([right, cleared, x]: typeof all[number]) {
  const answer: Answer = { parts: [{ name: "x", kind: "signed-number", value: String(x) }] };
  return {
    answer,
    features: { right },
    widths: { characters: prompt(right).length },
    steps: [`2x + x = ${cleared}`, `3x = ${cleared}`, `${cleared} ÷ 3 = ${x}`, String(x)].map(said),
  };
}

const printed = new Map(all.map(row => [prompt(row[0]), fact(row)]));
export const fractionEquationFacts: ShapeRegistration = {
  id: "eq.fraction",
  working: "fraction-equations",
  limits: { right: rangeLimit(1, 7) },
  read: rows => printed.get(expressionIn(rows) ?? "") ?? null,
  space: [...printed.keys()].map(line),
  cases: [{ name: "clear two denominators", limits: wide }],
  smallSpaces: [{ name: "two right sides", limits: { right: { min: 3, max: 4 } }, questions: [line(prompt(3)), line(prompt(4))] }],
  witnesses: [{ limit: "right", limits: { right: { min: 2, max: 4 } }, inside: line(prompt(3)), outside: line(prompt(6)) }],
  harder: [{ name: "larger right side", easier: line(prompt(1)), harder: line(prompt(7)) }],
  examples: [{ name: "clear denominators before collecting", rows: line(prompt(4)), ...fact(all[3]) }],
  refusedLimits: [{ name: "solution beyond the bound", raw: { right: { min: 1, max: 8 } }, problem: "right must be from 1 to 7" }],
  refusedRows: [
    { name: "wrong second denominator", rows: line("x/3 + x/9 = 4, x") },
    { name: "negative right side", rows: line("x/3 + x/6 = -4, x") },
    { name: "solution beyond the bound", rows: line(prompt(8)) },
  ],
};
