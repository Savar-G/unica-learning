import fc from "fast-check";
import { canonicalJson } from "../../hash";
import { POLYNOMIAL_STORY_TEMPLATE } from "../../layout/story-place";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const examples = [
  { object: "floor mat", length: "2x+3", width: "x+4", value: "6x+14" },
  { object: "paper strip", length: "x+5", width: "x+1", value: "4x+12" },
  { object: "fabric patch", length: "2x+2", width: "3y+5", value: "4x+6y+14" },
  { object: "chalkboard", length: "y+3", width: "x+4", value: "2x+2y+14" },
].map(({ object, length, width, value }) => ({
  name: object,
  rows: [`A rectangular ${object} is ${length} cm long and ${width} cm wide. Simplify its perimeter in centimetres.□`],
  answer: { parts: [{ name: "answer", kind: "simplified-expression" as const, value }] },
  steps: [said(`(${length}) + (${width}) + (${length}) + (${width}) = ${value}`), said(value)],
  features: { rectangles: { object, length, width } }, widths: { characters: value.length },
}));
const rectangles = examples.map(example => example.features.rectangles);
const has = (value: unknown, list: unknown) => Array.isArray(list) && list.some(item => canonicalJson(value) === canonicalJson(item));
const bad = { ...rectangles[0], width: "x-5" };

export const wordPerimeterFacts: ShapeRegistration = {
  id: "word.perimeter",
  working: "collect-terms",
  templates: new Map([[POLYNOMIAL_STORY_TEMPLATE, TEMPLATES.get(POLYNOMIAL_STORY_TEMPLATE)!]]),
  limits: { rectangles: {
    values: fc.subarray(rectangles, { minLength: 1 }), allows: has,
    widen: (a, b) => rectangles.filter(rectangle => has(rectangle, a) || has(rectangle, b)),
    bad: [undefined, [], [bad], [rectangles[0], rectangles[0]]],
  } },
  read: rows => examples.find(example => rows.length === 1 && rows[0] === example.rows[0]) ?? null,
  space: examples.map(example => example.rows),
  cases: [{ name: "perimeters in one and two letters", limits: { rectangles } }],
  smallSpaces: [{ name: "two rectangles", limits: { rectangles: rectangles.slice(0, 2) }, questions: examples.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "rectangles", limits: { rectangles: rectangles.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "a second variable", easier: examples[0].rows, harder: examples[2].rows }],
  examples,
  refusedLimits: [{ name: "may have a negative dimension", raw: { rectangles: [bad] }, problem: "rectangles need distinct pairs of positive linear dimensions" }],
  refusedRows: [{ name: "asks for area", rows: [examples[0].rows[0].replace("perimeter", "area")] }],
};
