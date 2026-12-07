import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const bounds = { min: 2, max: 9 }, all = { real: bounds, imaginary: bounds };
const text = (r: number, i: number) => `(${r}+${i}i) × i`;
const rows = (r: number, i: number) => line(text(r,i));
function read(lines: readonly string[]) {
  const m = /^\(([2-9])\+([2-9])i\) × i$/.exec(expressionIn(lines) ?? "");
  if (!m) return null;
  const [, r, i] = m, value = `-${i}+${r}i`;
  const answer: Answer = { parts: [{ name: "answer", kind: "complex-number", value }] };
  return { answer, widths: { characters: m[0].length }, features: { real: Number(r), imaginary: Number(i) },
    steps: [`${i} × (-1) = -${i}`, `${r} × 1 = ${r}`, value].map(said) };
}
const example = read(rows(2,3))!;
export const complexRegistration: ShapeRegistration = {
  id: "complex.product", working: "complex", limits: { real: rangeLimit(2,9), imaginary: rangeLimit(2,9) },
  read, space: Array.from({length:8}, (_, r) => Array.from({length:8}, (_, i) => rows(r+2,i+2))).flat(),
  cases: [{name:"multiply by i",limits:all}],
  smallSpaces: [{name:"real coefficient two",limits:{real:{min:2,max:2},imaginary:{min:2,max:3}},questions:[rows(2,2),rows(2,3)]}],
  witnesses: [
    {limit:"real",limits:{...all,real:{min:2,max:2}},inside:rows(2,3),outside:rows(3,3)},
    {limit:"imaginary",limits:{...all,imaginary:{min:2,max:2}},inside:rows(3,2),outside:rows(3,3)},
  ],
  harder:[{name:"larger components",easier:rows(2,2),harder:rows(9,9)}],
  examples:[{name:"quarter turn",rows:rows(2,3),answer:example.answer,steps:example.steps}],
  refusedLimits:[{name:"unsupported component",raw:{...all,real:{min:-1,max:3}},problem:"real must be from 2 to 9"}],
  refusedRows:[{name:"different multiplier",rows:line("(2+3i) × 2i")}],
};
