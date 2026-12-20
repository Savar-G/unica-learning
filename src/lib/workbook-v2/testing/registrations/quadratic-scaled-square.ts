import { FULL_WIDTH_WIDE_ANSWER, type Answer } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max = min) => ({ min, max });
const modes = ["multiple", "isolate", "fractions"] as const;
const odds = [3, 5, 7, 11, 13, 17, 19];
const rows = (mode: typeof modes[number], size: number): Rows => {
  const q = odds[size - 1];
  return line(mode === "multiple" ? `2x^2=${q}, x` : mode === "isolate" ?
    `2(x-${size})^2+${size}=${q + size}, x` : `x^2+(${q}/2)x=${size % 2 === 0 ? size / 2 : `${size}/2`}, x`);
};

function fact(mode: typeof modes[number], size: number) {
  const right = odds[size - 1];
  const radicand = mode === "fractions" ? right * right + size * 8 : right * 2;
  let outside = 1;
  for (let factor = Math.floor(Math.sqrt(radicand)); factor >= 2; factor--) if (radicand % (factor * factor) === 0) {
    outside = factor;
    break;
  }
  const radical = `${outside === 1 ? "" : outside}√${radicand / (outside * outside)}`;
  const value = mode === "multiple" ? `(±${radical})/2` : mode === "isolate" ? `(${2 * size}±${radical})/2` : `(-${right}±${radical})/4`;
  const work = mode === "multiple" ? `x^2 = ${right}/2` : mode === "isolate" ? `(x-${size})^2 = ${right}/2` :
    `(x+${right}/4)^2 = ${radicand}/16`;
  const answer: Answer = { parts: [{ name: "answer", kind: "finished-quadratic-root-set", value }] };
  return { rows: rows(mode, size), answer, features: { mode, size }, widths: { characters: value.length },
    steps: [said(work), said(value)] };
}
const entries = modes.flatMap(mode => Array.from({ length: 7 }, (_, i) => fact(mode, i + 1)));
const example = fact("isolate", 2);
export const scaledSquareFacts: ShapeRegistration = {
  id: "quadratic.scaled-square", working: "scaled-square",
  templates: new Map([[FULL_WIDTH_WIDE_ANSWER, TEMPLATES.get(FULL_WIDTH_WIDE_ANSWER)!]]),
  limits: { size: rangeLimit(1, 7), mode: choiceLimit(modes, "any") },
  space: entries.map(entry => entry.rows),
  read: printed => entries.find(entry => expressionIn(entry.rows) === expressionIn(printed)) ?? null,
  cases: [{ name: "isolate a square or complete a fractional square", limits: { mode: "any", size: range(1, 7) } }],
  smallSpaces: [{ name: "first two isolates", limits: { mode: "isolate", size: range(1, 2) }, questions: [rows("isolate", 1), example.rows] }],
  witnesses: [
    { limit: "mode", limits: { mode: "isolate", size: range(1, 7) }, inside: example.rows, outside: rows("multiple", 2) },
    { limit: "size", limits: { mode: "any", size: range(1, 2) }, inside: example.rows, outside: rows("isolate", 3) },
  ],
  harder: [{ name: "isolate the shifted square", easier: rows("multiple", 2), harder: example.rows }],
  examples: [{ name: "subtract the constant and rationalize the roots", rows: example.rows, answer: example.answer, steps: example.steps }],
  refusedRows: [{ name: "square right side", rows: line("2x^2=8, x") }],
  refusedLimits: [{ name: "size too large", raw: { mode: "multiple", size: range(8) }, problem: "size must be from 1 to 7" }],
};
