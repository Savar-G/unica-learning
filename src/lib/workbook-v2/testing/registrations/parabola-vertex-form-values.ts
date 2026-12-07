import type { Answer } from "../../contract";
import { line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const key = (x: number, y: number): Answer =>
  ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] });
const paper = (target: "vertex" | "y-intercept", inner: string, outer: string) =>
  line(`${target === "vertex" ? "Vertex" : "y-intercept"} of y=(x${inner})^2${outer}`);
const squares = [1, 4, 9, 16, 25, 36, 49, 64, 81, 100, 121, 144, 169, 196];
const known = new Map<string, { rows: Rows; printed: NonNullable<ReturnType<ShapeRegistration["read"]>> }>();
for (const [index, square] of squares.entries()) {
  const shift = index + 1;
  for (let offset = 1; offset <= squares.length; offset++) {
    const vertex = paper("vertex", `-${shift}`, `+${offset}`);
    const intercept = paper("y-intercept", `+${shift}`, `-${offset}`);
    const ordinate = square - offset;
    known.set(vertex[0], { rows: vertex, printed: {
      answer: key(shift, offset),
      features: { mode: "vertex", shift, offset },
      widths: { prompt: vertex[0].length },
      steps: [`0 - (-${shift}) = ${shift}`, `(${shift} - ${shift}) × (${shift} - ${shift}) + ${offset} = ${offset}`, `(${shift}, ${offset})`].map(said),
    } });
    known.set(intercept[0], { rows: intercept, printed: {
      answer: key(0, ordinate),
      features: { mode: "y-intercept", shift, offset },
      widths: { prompt: intercept[0].length },
      steps: ["0 = 0", `(0 + ${shift}) × (0 + ${shift}) - ${offset} = ${ordinate}`, `(0, ${ordinate})`].map(said),
    } });
  }
}

const wide = { min: 1, max: 14 };
const vertex = paper("vertex", "-5", "+7");
const intercept = paper("y-intercept", "+5", "-7");
const negative = paper("y-intercept", "+1", "-6");
const mixed = { mode: "any", shift: wide, offset: wide };
const vertexRange = { min: 1, max: 13 };
const vertices = { mode: "vertex", shift: vertexRange, offset: vertexRange };
const intercepts = { ...mixed, mode: "y-intercept" };

export const parabolaVertexFormValuesRegistration: ShapeRegistration = {
  id: "parabola.vertex-form-values",
  working: "fractions",
  limits: { mode: choiceLimit(["vertex", "y-intercept"], "any"), shift: rangeLimit(1, 14), offset: rangeLimit(1, 14) },
  read: rows => rows.length === 1 ? known.get(rows[0])?.printed ?? null : null,
  space: Array.from(known.values(), ({ rows }) => rows),
  cases: [
    { name: "vertex from the zero of the square", limits: vertices },
    { name: "y-intercept by substituting zero", limits: intercepts },
  ],
  smallSpaces: [{
    name: "one of each method at the same magnitudes",
    limits: { mode: "any", shift: { min: 4, max: 4 }, offset: { min: 4, max: 4 } },
    questions: [paper("vertex", "-4", "+4"), paper("y-intercept", "+4", "-4")],
  }],
  witnesses: [
    { limit: "mode", limits: vertices, inside: vertex, outside: intercept },
    { limit: "shift", limits: { ...mixed, shift: { min: 5, max: 7 } }, inside: intercept, outside: negative },
    { limit: "offset", limits: { ...mixed, offset: { min: 7, max: 8 } }, inside: intercept, outside: negative },
  ],
  harder: [{ name: "larger numbers in vertex form", easier: vertex, harder: paper("vertex", "-11", "+12") }],
  examples: [
    { name: "the square vanishes at the first coordinate", rows: vertex, answer: key(5, 7),
      steps: ["0 - (-5) = 5", "(5 - 5) × (5 - 5) + 7 = 7", "(5, 7)"].map(said) },
    { name: "the ordinate can be negative when x is zero", rows: negative, answer: key(0, -5),
      steps: ["0 = 0", "(0 + 1) × (0 + 1) - 6 = -5", "(0, -5)"].map(said) },
  ],
  refusedLimits: [
    { name: "no graph mode", raw: { ...mixed, mode: "graph" }, problem: 'mode must be "vertex" or "y-intercept" or "any"' },
    { name: "no zero magnitude", raw: { ...mixed, shift: { min: 0, max: 6 } }, problem: "shift must be from 1 to 14" },
  ],
  refusedRows: [
    { name: "keep the signs of the vertex exercise", rows: paper("vertex", "+5", "+7") },
    { name: "keep the signs of the y-intercept exercise", rows: paper("y-intercept", "+5", "+7") },
    { name: "reject expanded form", rows: line("Vertex of y=x^2-10x+32") },
    { name: "reject a graph instruction", rows: line("Graph y=(x-5)^2+7") },
    { name: "reject a magnitude outside the question space", rows: paper("y-intercept", "+15", "-7") },
  ],
};
