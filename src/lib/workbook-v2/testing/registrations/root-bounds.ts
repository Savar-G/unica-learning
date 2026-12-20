import type { Answer } from "../../contract";
import { said } from "../fraction-facts";
import { TEMPLATES, WRITTEN_FIELDS_TEMPLATE } from "../../layout/templates";
import { rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const limits = (min: number, max: number) => ({ radicand: { min, max } });
const rows = (n: number): Rows => [`x = √(${n})`, "Value or bounds□"];
const squares = Array.from({ length: 11 }, (_, i) => (i + 1) * (i + 1));
function read(input: Rows) {
  const n = Number(/^x = √\(([1-9]\d*)\)$/.exec(input[0])?.[1]);
  if (n < 4 || n > 120 || input[1] !== "Value or bounds□" || input.length !== 2) return null;
  const index = squares.findIndex(square => square >= n);
  if (index < 0) return null;
  const whole = squares[index] === n, high = index + 1;
  const value = whole ? `x=${high}` : `${index}<x<${high}`;
  const work = whole ? `${high} × ${high} = ${n}` : `${squares[index - 1]} < ${n} < ${squares[index]}`;
  const answer: Answer = { parts: [{ name: "answer", kind: "exact-range", value }] };
  return { features: { radicand: n }, widths: { key: value.length }, answer, steps: [said(work), said(value)] };
}
const example = rows(15);
const result = read(example)!;
export const rootBoundsFacts: ShapeRegistration = {
  id: "root.bounds",
  working: "root-bounds",
  templates: new Map([[WRITTEN_FIELDS_TEMPLATE, TEMPLATES.get(WRITTEN_FIELDS_TEMPLATE)!]]),
  limits: { radicand: rangeLimit(4, 120) },
  space: Array.from({ length: 117 }, (_, i) => rows(i + 4)),
  read,
  cases: [{ name: "whole and bounded roots", limits: limits(4, 120) }],
  smallSpaces: [{ name: "one exact, one between squares", limits: limits(4,5), questions: [rows(4), rows(5)] }],
  witnesses: [{ limit: "radicand", limits: limits(9, 30), inside: example, outside: rows(4) }],
  harder: [{ name: "larger neighbouring squares", easier: rows(5), harder: rows(99) }],
  examples: [{ name: "read consecutive squares", rows: example, answer: result.answer, steps: result.steps }],
  refusedRows: [{ name: "missing answer label", rows: [example[0]] }, { name: "outside the root pool", rows: rows(121) }],
  refusedLimits: [{ name: "less than four", raw: limits(3, 16), problem: "radicand must be from 4 to 120" }],
};
