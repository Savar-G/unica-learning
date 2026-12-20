import { FULL_WIDTH_MATH, type Answer } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const modes = ["through", "negative", "fractional", "point-slope", "parallel", "horizontal", "vertical"] as const;
type Mode = typeof modes[number];
const range = (min: number, max = min) => ({ min, max });
const limits = { mode: "any", offset: range(-3, 3) };
const signed = (n: number) => n === 0 ? "" : n < 0 ? String(n) : "+" + n;
function fact(mode: Mode, offset: number) {
  const forms = {
    through: [`(0, ${offset}) and (2, ${offset + 4})`, `y=2x${signed(offset)}`, "2", `(0, ${offset})`],
    negative: [`(-4, ${offset - 5}) and (-2, ${offset - 3})`, `y=x${signed(offset - 1)}`, "1", `(-4, ${offset - 5})`],
    fractional: [`(-2, ${offset - 3}) and (4, ${offset})`, `y=1/2x${signed(offset - 2)}`, "1/2", `(-2, ${offset - 3})`],
    "point-slope": [`Slope 2 through (1, ${offset + 2})`, `y=2x${signed(offset)}`, "2", `(1, ${offset + 2})`],
    parallel: [`Parallel to y=3x${signed(offset + 1)} through (-1, ${offset - 3})`, `y=3x${signed(offset)}`, "3", `(-1, ${offset - 3})`],
    horizontal: [`(-2, ${offset}) and (3, ${offset})`, `y=${offset}`, "0", `(-2, ${offset})`],
    vertical: [`(${offset + 4}, -2) and (${offset + 4}, 3)`, `x=${offset + 4}`, "", ""],
  };
  const [text, value, slope, point] = forms[mode];
  const answer: Answer = { parts: [{ name: "answer", value, kind: "line-equation" }] };
  const work = slope ? `Use slope ${slope} and substitute ${point} to find the intercept.` : `Both points have x-coordinate ${offset + 4}.`;
  return { text, answer, features: { mode, offset }, widths: { prompt: text.length }, steps: [said(work), said(value)] };
}
const entries = modes.flatMap(mode => Array.from({ length: 7 }, (_, i) => fact(mode, i - 3)));
const example = fact("fractional", 0);

export const fullLineEquationFacts: ShapeRegistration = {
  id: "line.full-equation", working: "full-line-equation",
  templates: new Map([[FULL_WIDTH_MATH, TEMPLATES.get(FULL_WIDTH_MATH)!]]),
  limits: { mode: choiceLimit(modes, "any"), offset: rangeLimit(-3, 3) },
  space: entries.map(entry => line(entry.text)),
  read: rows => entries.find(entry => entry.text === expressionIn(rows)) ?? null,
  cases: [{ name: "line equations in their standard forms", limits }],
  smallSpaces: [{ name: "half slope", limits: { mode: "fractional", offset: range(0, 1) }, questions: [line(example.text), line(fact("fractional", 1).text)] }],
  witnesses: [
    { limit: "mode", limits: { ...limits, mode: "fractional" }, inside: line(example.text), outside: line(fact("vertical", 0).text) },
    { limit: "offset", limits: { ...limits, offset: range(0, 2) }, inside: line(example.text), outside: line(fact("fractional", -3).text) },
  ],
  harder: [{ name: "fractional slope", easier: line(fact("through", 0).text), harder: line(example.text) }],
  examples: [{ name: "equation through two points", rows: line(example.text), answer: example.answer, steps: example.steps }],
  refusedRows: [{ name: "one point alone", rows: line("(-2, -3)") }],
  refusedLimits: [{ name: "outside the grid", raw: { ...limits, offset: range(4) }, problem: "offset must be from -3 to 3" }],
};
