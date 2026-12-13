import fc from "fast-check";
import { canonicalJson } from "../../hash";
import { POLYNOMIAL_STORY_TEMPLATE } from "../../layout/story-place";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const cases = [
  {
    figure: { form: "square-side", object: "cork tile", expression: "4x^2+12x+9" },
    print: "A square cork tile has area 4 x^2 + 12 x + 9 square centimetres. Assume x is positive. Find its side length in centimetres.",
    product: "(2x+3)^2", value: "2x+3", last: ["(2x+3) × (2x+3) = (2x+3)^2"],
  },
  {
    figure: { form: "rectangle-width", object: "glass tray", expression: "6x^2+13x+6", length: "2x+3" },
    print: "A rectangular glass tray has area 6 x^2 + 13 x + 6 square centimetres and length 2x+3 cm. Assume x is positive. Factor the area to find its width in centimetres.",
    product: "(3x+2)(2x+3)", value: "3x+2", last: ["(3x+2)(2x+3) ÷ (2x+3) = 3x+2"],
  },
  {
    figure: { form: "factor-area", object: "garden frame", expression: "x^2-9" },
    print: "A rectangular garden frame has area x^2 − 9 square centimetres. Factor its area completely.",
    product: "(x-3)(x+3)", value: "(x-3)(x+3)", last: [],
  },
  {
    figure: { form: "bracket-area", object: "model panel", expression: "3(x+2)^2+5(x+2)" },
    print: "A rectangular model panel has area 3 (x + 2)^2 + 5 (x + 2) square centimetres. Factor its area completely.",
    product: "(x+2)(3x+11)", value: "(x+2)(3x+11)", last: [],
  },
  {
    figure: { form: "bracket-volume", object: "foam block", expression: "2x(x+1)^2+4x(x+1)" },
    print: "A solid foam block has volume 2 x (x + 1)^2 + 4 x (x + 1) cubic centimetres. Factor its volume completely.",
    product: "2x(x+1)(x+3)", value: "2x(x+1)(x+3)", last: [],
  },
  {
    figure: { form: "substitution-area", object: "desk mat", expression: "(x+2)^2+6(x+2)+9" },
    print: "A rectangular desk mat has area (x + 2)^2 + 6 (x + 2) + 9 square centimetres. Factor its area completely.",
    product: "(x+5)^2", value: "(x+5)^2", last: [],
  },
  {
    figure: { form: "fourth-area", object: "wood panel", expression: "x^4-16" },
    print: "A rectangular wood panel has area x^4 − 16 square centimetres. Factor its area completely.",
    product: "(x-2)(x+2)(x^2+4)", value: "(x-2)(x+2)(x^2+4)", last: [],
  },
];

const examples = cases.map(({ figure, print, product, value, last }) => ({
  name: figure.object, rows: [print + "□"],
  answer: { parts: [{ name: "answer", kind: "simplified-expression" as const, value }] },
  steps: [`${figure.expression} = ${product}`, ...last, value].map(said),
  features: { figures: figure }, widths: { characters: value.length },
}));
const figures = cases.map(item => item.figure);
const has = (value: unknown, list: unknown) => Array.isArray(list) && list.some(item => canonicalJson(item) === canonicalJson(value));
const bad = { ...cases[1].figure, length: "2x+1" };
const negativeSquareSide = { form: "square-side", object: "paper mat", expression: "x^2-6x+9" };
const badFigure = "figures must contain distinct factorable measurements and matching given sides";

export const wordFactoredMeasureFacts: ShapeRegistration = {
  id: "word.factored-measure",
  working: "factored-measure",
  templates: new Map([[POLYNOMIAL_STORY_TEMPLATE, TEMPLATES.get(POLYNOMIAL_STORY_TEMPLATE)!]]),
  limits: { figures: {
    values: fc.subarray(figures, { minLength: 1 }), allows: has,
    widen: (a, b) => figures.filter(figure => has(figure, a) || has(figure, b)),
    bad: [undefined, [], [bad], [negativeSquareSide], [figures[0], figures[0]]],
  } },
  read: rows => examples.find(example => rows.length === 1 && rows[0] === example.rows[0]) ?? null,
  space: examples.map(example => example.rows),
  cases: [{ name: "area, volume, and missing sides", limits: { figures } }],
  smallSpaces: [{ name: "missing dimensions", limits: { figures: figures.slice(0, 2) }, questions: examples.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "figures", limits: { figures: figures.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "common bracket and common letter", easier: examples[0].rows, harder: examples[4].rows }],
  examples,
  refusedLimits: [
    { name: "given side is not a factor", raw: { figures: [bad] }, problem: badFigure },
    { name: "a square side would be negative for some positive x", raw: { figures: [negativeSquareSide] }, problem: badFigure },
  ],
  refusedRows: [
    { name: "wrong volume unit", rows: [examples[4].rows[0].replace("cubic", "square")] },
    { name: "missing positivity condition", rows: [examples[0].rows[0].replace(" Assume x is positive.", "")] },
    { name: "a square side would be negative for some positive x", rows: [
      "A square paper mat has area x^2 − 6 x + 9 square centimetres. Assume x is positive. Find its side length in centimetres.□",
    ] },
  ],
};
