import type { Answer } from "../contract";
import { TEMPLATES } from "../layout/templates";
import { GRID_FIELDS_PRACTICE } from "../layout/practice-ink";
import { said } from "./fraction-facts";
import { choiceLimit, rangeLimit, type Rows, type ShapeRegistration } from "./shape-registration";

const parameterForms = ["table", "table-half", "read", "draw", "draw-half"] as const;
const pointForms = ["points", "through-point"] as const;
type Mode = typeof parameterForms[number] | typeof pointForms[number];
const range = (min: number, max = min) => ({ min, max });
const spans = { rise: range(-3, 3), intercept: range(-3, 3) };
const seq = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => i + lo);

function fact(mode: Mode, rise: number, intercept: number) {
  const half = mode === "table-half" || mode === "draw-half";
  const m = half ? rise / 2 : rise;
  if (!m || (half ? rise % 2 === 0 : Math.abs(rise) > 2) ||
      Math.max(Math.abs(intercept + 2 * m), Math.abs(intercept - 2 * m)) > 6 || (mode === "draw-half" && intercept >= 0)) return null;
  const prefix = mode === "read" ? "Read" : mode === "draw" || mode === "draw-half" ? "Draw" : "Plot";
  const magnitude = half ? `${Math.abs(rise)}⁄2 ` : Math.abs(rise) === 1 ? "" : `${Math.abs(rise)} `;
  const coefficient = (rise < 0 ? "− " : "") + magnitude;
  const tail = intercept === 0 ? "" : ` ${intercept < 0 ? "−" : "+"} ${Math.abs(intercept)}`;
  const prompt = mode === "through-point" ? `Through (-2, ${intercept - 2 * m}) with slope ${rise < 0 ? "− " : ""}${Math.abs(rise)}` :
    `${prefix} y = ${coefficient}x${tail}`;
  const coordinates = mode === "points" || mode === "through-point";
  const table = mode === "table" || mode === "table-half";
  const labels = coordinates ? ["y-intercept", "Point at x = 2"] : table ? ["y when x = -2", "y when x = 2"] : ["Slope", "y-intercept"];
  const rows = [prompt, ...labels.map(label => label + "□")];
  const yAt = (x: number) => m * x + intercept;
  const slope = half ? (rise < 0 ? "-" : "") + (Math.abs(rise) === 3 ? "1 1/2" : "1/2") : String(rise);
  const values = coordinates ? [`(0, ${yAt(0)})`, `(2, ${yAt(2)})`] : table ? [String(yAt(-2)), String(yAt(2))] : [slope, String(yAt(0))];
  const answer: Answer = { parts: values.map((value, i) => ({ name: `blank-${i + 1}`, kind: coordinates ? "ordered-coordinates" : "fraction", value })) };
  const work = coordinates || table ? "Substitute the given x-values into the line rule." :
    "The coefficient of x is the slope. At x = 0, the y-value is the intercept.";
  return { rows, answer, features: { mode, rise, intercept }, widths: { prompt: prompt.length, answer: Math.max(...values.map(value => value.length)) },
    steps: [said(work), said(values.join(", "))] };
}

export function lineRuleFacts(id: string, coordinateParts: boolean): ShapeRegistration {
  const modes = coordinateParts ? pointForms : parameterForms;
  const first = modes[0];
  const last = modes.at(-1)!;
  const example = fact(first, 1, -1)!;
  const later = fact(last, 1, -1)!;
  const other = fact(first, 2, 0)!;
  const entries = modes.flatMap(mode => seq(-3, 3).flatMap(rise => seq(-3, 3).flatMap(b => {
    const found = fact(mode, rise, b);
    return found ? [found] : [];
  })));
  return {
    id, working: "line-worksheet",
    templates: new Map([[GRID_FIELDS_PRACTICE, TEMPLATES.get(GRID_FIELDS_PRACTICE)!]]),
    limits: { mode: choiceLimit(modes, "any"), rise: rangeLimit(-3, 3), intercept: rangeLimit(-3, 3) },
    space: entries.map(entry => entry.rows),
    read: rows => entries.find(entry => entry.rows.length === rows.length && rows.every((row, i) => row === entry.rows[i])) ?? null,
    cases: [{ name: "all line worksheet forms", limits: { ...spans, mode: "any" } }],
    smallSpaces: [{
      name: "one slope at two intercepts",
      limits: { mode: first, rise: range(1), intercept: range(-1, 0) },
      questions: [example.rows, fact(first, 1, 0)!.rows],
    }],
    witnesses: [
      { limit: "mode", limits: { ...spans, mode: first }, inside: example.rows, outside: later.rows },
      { limit: "rise", limits: { ...spans, mode: first, rise: range(1) }, inside: example.rows, outside: other.rows },
      { limit: "intercept", limits: { ...spans, mode: first, intercept: range(-1) }, inside: example.rows, outside: other.rows },
    ],
    harder: [{ name: "steeper slope", easier: fact(first, 1, 0)!.rows, harder: other.rows }],
    examples: [{ name: "read the two labelled values", rows: example.rows, answer: example.answer, steps: example.steps }],
    refusedRows: [{ name: "missing a response", rows: [example.rows[0], example.rows[1]] as Rows }],
    refusedLimits: [{ name: "zero slope outside these forms", raw: { ...spans, mode: first, rise: range(0) }, problem: "no question meets these limits" }],
  };
}
