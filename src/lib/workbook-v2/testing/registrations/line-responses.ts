import { SIDE_GRAPH_FIELDS_TEMPLATE } from "../../layout/practice-ink";
import { TEMPLATES } from "../../layout/templates";
import type { Answer, AnswerPartKind } from "../../contract";
import { said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const modes = ["points", "standard", "intercepts", "horizontal", "vertical"] as const;
type Mode = typeof modes[number];
const range = (min: number, max = min) => ({ min, max });
const limits = { mode: "any", rise: range(-3, 3), zero: range(-3, 3) };
const seq = [-3, -2, -1, 0, 1, 2, 3];
const xTerm = (m: number) => m === 1 ? "x" : m === -1 ? "-x" : `${m}x`;
const offset = (n: number) => n === 0 ? "" : n > 0 ? `+${n}` : String(n);
const pair = (x: number, y: number) => `(${x}, ${y})`;
const parts = (pairs: readonly (readonly [AnswerPartKind, string])[]): Answer =>
  ({ parts: pairs.map(([kind, value], i) => ({ name: `blank-${i + 1}`, kind, value })) });

function entry(mode: Mode, rise: number, zero: number) {
  const b = -rise * zero || 0;
  let rows: Rows, answer: Answer, work: string;
  if (mode === "horizontal" || mode === "vertical") {
    const vertical = mode === "vertical";
    rows = vertical ? [`Draw x=${zero}`, "y = -2□"] : [`Draw y=${zero}`, "x = 2□"];
    answer = parts([["ordered-coordinates", vertical ? pair(zero, -2) : pair(2, zero)]]);
    work = vertical ? "The x-coordinate is fixed. Use the y-coordinate requested in the box." :
      "The y-coordinate is fixed. Use the x-coordinate requested in the box.";
  } else if (mode === "points") {
    const at = (x: number) => rise / 2 * (x - 2 * zero);
    const yAtFirst = at(-2), yAtSecond = at(2);
    const m = (yAtSecond - yAtFirst) / 4;
    const lean = Number.isInteger(m) ? String(m) : `${2 * m}/2`;
    const mText = m === 1 ? "" : m === -1 ? "-" : lean;
    rows = [`(-2,${yAtFirst}), (2,${yAtSecond})`, "Slope□", "Rule□"];
    const magnitude = Math.abs(m), sign = m < 0 ? "-" : "";
    const slope = magnitude === 1.5 ? sign + "1 1/2" : lean;
    answer = parts([["fraction", slope], ["line-equation", `y=${mText}x${offset((yAtFirst + yAtSecond) / 2)}`]]);
    work = "Use the rise and run for the slope. Substitute a point to find the y-intercept.";
  } else {
    const rule = `y=${xTerm(rise)}${offset(b)}`;
    const intercepts = [["ordered-coordinates", pair(zero, 0)], ["ordered-coordinates", pair(0, b)]] as const;
    if (mode === "standard") {
      rows = [`${xTerm(rise)}-y=${-b}`, "Rule□", "x-int.□", "y-int.□"];
      answer = parts([["line-equation", rule], ...intercepts]);
      work = "Isolate y. For each intercept, set the other coordinate to zero.";
    } else {
      rows = [rule, "x-int.□", "y-int.□"];
      answer = parts(intercepts);
      work = "Set x to zero for the y-intercept and set y to zero for the x-intercept.";
    }
  }
  return { rows, answer, features: { mode, rise, zero }, widths: { width: 100 * Math.max(...answer.parts.map(part => part.value.length)) + rows[0].length },
    steps: [said(work), said(answer.parts.map(part => part.value).join(", "))] };
}

const space = modes.flatMap(mode => seq.flatMap(rise => seq.filter(zero =>
  mode === "horizontal" || mode === "vertical" ? rise === 0 :
    rise !== 0 && (mode !== "points" || Math.abs(rise * zero) + Math.abs(rise) <= 6)).map(zero => entry(mode, rise, zero))));
const example = entry("standard", 2, 2);
export const lineResponsesFacts: ShapeRegistration = {
  id: "line.responses", working: "line-worksheet",
  templates: new Map([[SIDE_GRAPH_FIELDS_TEMPLATE, TEMPLATES.get(SIDE_GRAPH_FIELDS_TEMPLATE)!]]),
  limits: { mode: choiceLimit(modes, "any"), rise: rangeLimit(-3, 3), zero: rangeLimit(-3, 3) },
  space: space.map(entry => entry.rows),
  read: rows => space.find(entry => entry.rows.length === rows.length && entry.rows.every((text, i) => text === rows[i])) ?? null,
  cases: [{ name: "slope, both intercepts and constant lines", limits }],
  smallSpaces: [{ name: "two positive x-intercepts", limits: { mode: "standard", rise: range(2), zero: range(1, 2) },
    questions: [entry("standard", 2, 1).rows, example.rows] }],
  witnesses: [
    { limit: "mode", limits: { ...limits, mode: "standard" }, inside: example.rows, outside: entry("intercepts", 2, 2).rows },
    { limit: "rise", limits: { ...limits, rise: range(2) }, inside: example.rows, outside: entry("standard", 1, 2).rows },
    { limit: "zero", limits: { ...limits, zero: range(2) }, inside: example.rows, outside: entry("standard", 2, 1).rows },
  ],
  harder: [{ name: "larger slope and intercept", easier: entry("standard", 1, 0).rows, harder: example.rows }],
  examples: [{ name: "rearrange a line and read both intercepts", rows: example.rows, answer: example.answer, steps: example.steps }],
  refusedRows: [{ name: "omitted x-intercept field", rows: [example.rows[0], "Rule□", "y-int.□"] }],
  refusedLimits: [{ name: "horizontal lines have no rising coefficient", raw: { ...limits, mode: "horizontal", rise: range(2) }, problem: "no question meets these limits" }],
};
