import fc from "fast-check";
import type { Answer } from "../../contract";
import { canonicalJson } from "../../hash";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const controls = [
  { figure: { object: "card", length: 2, width: 3 }, value: "6x^2" },
  { figure: { object: "sign", length: 3, width: 9 }, value: "27x^2" },
  { figure: { object: "mat", length: 4, width: 8 }, value: "32x^2" },
  { figure: { object: "tile", length: 5, width: 6 }, value: "30x^2" },
  { figure: { object: "box", edge: 2 }, value: "8x^3" },
  { figure: { object: "block", edge: 5 }, value: "125x^3" },
  { figure: { object: "model", edge: 9 }, value: "729x^3" },
  { figure: { object: "cork coaster", side: 3 }, value: "9x^2" },
];
const figures = controls.map(({ figure }) => figure);
const has = (figure: unknown, limits: unknown): boolean =>
  Array.isArray(limits) && limits.some(value => canonicalJson(value) === canonicalJson(figure));

const examples = controls.map(({ figure, value }) => {
  const { object, edge, side, length, width } = figure;
  const rows = [edge
    ? `A cube-shaped ${object} has edges ${edge}x cm long. Write its volume in cubic centimetres as one monomial.□`
    : side ? `A square ${object} has sides ${side}x cm long. Write its area in square centimetres as one monomial.□`
    : `A rectangular ${object} is ${length}x cm long and ${width}x cm wide. Write its area in square centimetres as one monomial.□`];
  const answer: Answer = { parts: [{ name: "answer", kind: "simplified-expression", value }] };
  const product = edge ? [edge, edge, edge] : side ? [side, side] : [length, width];
  return {
    name: object, rows, answer, steps: [said(`${product.map(n => `${n}x`).join(" × ")} = ${value}`), said(value)],
    features: { figures: figure }, widths: { characters: value.length },
  };
});

export const wordMonomialMeasureFacts: ShapeRegistration = {
  id: "word.monomial-measure",
  working: "monomial-products",
  limits: { figures: {
    values: fc.subarray(figures, { minLength: 1 }),
    allows: has,
    widen: (a, b) => figures.filter(figure => has(figure, a) || has(figure, b)),
    bad: [undefined, [], [figures[0], figures[0]], [{ object: "panel", length: 0, width: 3 }]],
  } },
  read: rows => examples.find(example => rows.length === 1 && rows[0] === example.rows[0]) ?? null,
  space: examples.map(example => example.rows),
  cases: [{ name: "areas and volumes", limits: { figures } }],
  smallSpaces: [{ name: "two rectangles", limits: { figures: figures.slice(0, 2) }, questions: examples.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "figures", limits: { figures: figures.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "multiply three sides", easier: examples[0].rows, harder: examples[4].rows }],
  examples,
  refusedLimits: [{ name: "zero width", raw: { figures: [{ object: "panel", length: 2, width: 0 }] },
    problem: "figures need an object name and whole coefficients from 2 to 9" }],
  refusedRows: [
    { name: "cube with square units", rows: [examples[4].rows[0].replace("cubic", "square")] },
    { name: "square with cubic units", rows: [examples[7].rows[0].replace("square centimetres", "cubic centimetres")] },
  ],
};
