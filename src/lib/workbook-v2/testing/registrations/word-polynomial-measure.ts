import fc from "fast-check";
import { canonicalJson } from "../../hash";
import { POLYNOMIAL_STORY_TEMPLATE } from "../../layout/story-place";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const samples = [
  { form: "rectangle", object: "card", sides: ["x+2", "x+3"], value: "x^2+5x+6" },
  { form: "rectangle", object: "mat", sides: ["2x+1", "3x+2"], value: "6x^2+7x+2" },
  { form: "box", object: "display", sides: ["x+1", "x+2", "x+3"], value: "x^3+6x^2+11x+6" },
  { form: "box", object: "model", sides: ["2x+1", "3x+2", "4x+3"], value: "24x^3+46x^2+29x+6" },
  { form: "square", object: "tile", sides: ["2x+3"], value: "4x^2+12x+9" },
  { form: "square", object: "cover", sides: ["3x+1"], value: "9x^2+6x+1" },
  { form: "difference", object: "cloth", sides: ["x+6", "x+2"], value: "8x+32" },
  { form: "difference", object: "foam", sides: ["3x+4", "2x+1"], value: "5x^2+20x+15" },
];
const figures = samples.map(({ form, object, sides }) => ({ form, object, sides }));
const has = (value: unknown, list: unknown) => Array.isArray(list) && list.some(item => canonicalJson(item) === canonicalJson(value));
const examples = samples.map(({ form, object, sides, value }, i) => {
  const [a,b,c] = sides;
  const prompts: Record<string, string> = {
    rectangle: `A rectangular ${object} is ${a} cm long and ${b} cm wide. Expand its area in square centimetres.`,
    box: `A ${object} box has edges ${a} cm, ${b} cm and ${c} cm. Expand its volume in cubic centimetres in descending powers.`,
    square: `A square ${object} has side ${a} cm. Use the square formula to expand its area in square centimetres.`,
    difference: `Two square ${object} samples have sides ${a} cm and ${b} cm. Use a formula to expand the difference in their areas in square centimetres.`,
  };
  const expression = form === "square" ? `(${a})^2` : form === "difference" ? `(${a})^2-(${b})^2` : sides.map(side => `(${side})`).join("");
  return { name: object, rows: [prompts[form] + "□"], answer: { parts: [{ name: "answer", kind: "simplified-expression" as const, value }] },
    steps: [said(`${expression} = ${value}`), said(value)], features: { figures: figures[i] }, widths: { characters: value.length } };
});
const bad = { ...figures[0], sides: ["x-2", "x+3"] };
export const wordPolynomialMeasureFacts: ShapeRegistration = {
  id: "word.polynomial-measure",
  working: "polynomial-identities",
  templates: new Map([[POLYNOMIAL_STORY_TEMPLATE, TEMPLATES.get(POLYNOMIAL_STORY_TEMPLATE)!]]),
  limits: { figures: {
    values: fc.subarray(figures, { minLength: 1 }),
    allows: has,
    widen: (a, b) => figures.filter(figure => has(figure, a) || has(figure, b)),
    bad: [undefined, [], [bad], [figures[0], figures[0]]],
  } },
  read: rows => examples.find(example => rows.length === 1 && example.rows[0] === rows[0]) ?? null,
  space: examples.map(({ rows }) => rows),
  cases: [{ name: "areas, volumes and area comparisons", limits: { figures } }],
  smallSpaces: [{ name: "two rectangles", limits: { figures: figures.slice(0,2) }, questions: examples.slice(0,2).map(({ rows }) => rows) }],
  witnesses: [{ limit: "figures", limits: { figures: figures.slice(0,1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "expand and compare two squares", easier: examples[0].rows, harder: examples[7].rows }],
  examples,
  refusedLimits: [{ name: "dimensions may become negative", raw: { figures: [bad] }, problem: "figures need positive binomial dimensions and, for a comparison, the larger square first" }],
  refusedRows: [{ name: "wrong volume unit", rows: [examples[2].rows[0].replace("cubic", "square")] }],
};
