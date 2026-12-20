import { type Answer } from "../../contract";
import { GRID_FIELDS_PRACTICE } from "../../layout/practice-ink";
import { TEMPLATES } from "../../layout/templates";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const modes = ["greater", "horizontal", "two-curves"] as const;
type Mode = typeof modes[number];
const range = (min: number, max = min) => ({ min, max });
const limits = { mode: "any", shift: range(-3, 3) };
const signed = (n: number) => n === 0 ? "" : n < 0 ? ` − ${Math.abs(n)}` : ` + ${n}`;
function fact(mode: Mode, shift: number) {
  const [equations, left, right, working] = mode === "greater" ?
    [`y = x^2${signed(shift - 2)} , y = x + ${4 + shift}`, "", `(3, ${7 + shift})`, "(x+2)(x-3)=0"] :
    mode === "horizontal" ? [`y = (x − 1)^2${signed(shift)} , y = ${4 + shift}`, `(-1, ${4 + shift})`, `(3, ${4 + shift})`, "(x-1)^2=4"] :
    [`y = x^2${signed(shift)} , y = − x^2 + 2 x + ${4 + shift}`, `(-1, ${1 + shift})`, `(2, ${4 + shift})`, "(x+1)(x-2)=0"];
  const rows = [equations, ...(left ? ["Smaller x-coordinate□"] : []), "Greater x-coordinate□"];
  const parts: Answer["parts"] = (left ? [left, right] : [right]).map((value, i) => ({ name: `blank-${i + 1}`, value, kind: "ordered-coordinates" }));
  return { rows, features: { mode, shift }, widths: { answer: Math.max(...parts.map(part => part.value.length)) }, answer: { parts },
    steps: [{ text: working, marks: [] }, { text: parts.map(part => part.value).join(", "), marks: [] }] };
}
const entries = modes.flatMap(mode => Array.from({ length: 7 }, (_, i) => fact(mode, i - 3)));
const example = fact("horizontal", 0);

export const parabolaCrossingsFacts: ShapeRegistration = {
  id: "parabola.crossings", working: "parabola-crossings",
  templates: new Map([[GRID_FIELDS_PRACTICE, TEMPLATES.get(GRID_FIELDS_PRACTICE)!]]),
  limits: { mode: choiceLimit(modes, "any"), shift: rangeLimit(-3, 3) },
  space: entries.map(entry => entry.rows),
  read: rows => entries.find(entry => entry.rows.length === rows.length && entry.rows.every((row, i) => row === rows[i])) ?? null,
  cases: [{ name: "line and curve crossings", limits }],
  smallSpaces: [{ name: "one coordinate with two shifts", limits: { mode: "greater", shift: range(0, 1) }, questions: [fact("greater", 0).rows, fact("greater", 1).rows] }],
  witnesses: [
    { limit: "mode", limits: { ...limits, mode: "horizontal" }, inside: example.rows, outside: fact("greater", 0).rows },
    { limit: "shift", limits: { ...limits, shift: range(-1, 1) }, inside: example.rows, outside: fact("horizontal", -3).rows },
  ],
  harder: [{ name: "find both crossings of two curves", easier: fact("greater", 0).rows, harder: fact("two-curves", 0).rows }],
  examples: [{ name: "find both crossings of a horizontal line", rows: example.rows, answer: example.answer, steps: example.steps }],
  refusedRows: [{ name: "missing the second answer box", rows: example.rows.slice(0, -1) }],
  refusedLimits: [{ name: "outside the grid", raw: { ...limits, shift: range(4) }, problem: "shift must be from -3 to 3" }],
};
