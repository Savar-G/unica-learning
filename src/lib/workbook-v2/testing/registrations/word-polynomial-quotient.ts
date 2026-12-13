import fc from "fast-check";
import { canonicalJson } from "../../hash";
import { POLYNOMIAL_STORY_TEMPLATE } from "../../layout/story-place";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const examples = [
  {
    name: "divide area by length",
    story: { form: "rectangle", object: "floor mat", total: "12x^2+18x", divisor: "3x" },
    row: "A rectangular floor mat has area 12 x^2 + 18 x square centimetres and length 3x cm. Write its width in centimetres as a simplified expression.□",
    value: "4x+6",
    working: ["12x^2 ÷ (3x) = 4x", "18x ÷ (3x) = 6"],
  },
  {
    name: "divide among a variable number of boxes",
    story: { form: "sharing", object: "stickers", total: "18x^3+12x^2+6x", divisor: "6x" },
    row: "Share 18 x^3 + 12 x^2 + 6 x stickers equally among 6x boxes. Write the number in each box as a simplified expression.□",
    value: "3x^2+2x+1",
    working: ["18x^3 ÷ (6x) = 3x^2", "12x^2 ÷ (6x) = 2x", "6x ÷ (6x) = 1"],
  },
  {
    name: "a fractional width",
    story: { form: "rectangle", object: "glass pane", total: "5x^2+8x", divisor: "2x" },
    row: "A rectangular glass pane has area 5 x^2 + 8 x square centimetres and length 2x cm. Write its width in centimetres as a simplified expression.□",
    value: "5/2x+4",
    working: ["5x^2 ÷ (2x) = 5/2x", "8x ÷ (2x) = 4"],
  },
].map(({ name, story, row, value, working }) => ({
  name, rows: [row], answer: { parts: [{ name: "answer", kind: "simplified-expression" as const, value }] },
  steps: [...working, value].map(said), features: { stories: story }, widths: { characters: value.length },
}));
const stories = examples.map(example => example.features.stories);
const has = (value: unknown, list: unknown) =>
  Array.isArray(list) && list.some(item => canonicalJson(item) === canonicalJson(value));
const noWholeShare = { ...stories[1], total: "19x^3+12x^2+6x" };

export const wordPolynomialQuotientFacts: ShapeRegistration = {
  id: "word.polynomial-quotient",
  working: "polynomial-identities",
  templates: new Map([[POLYNOMIAL_STORY_TEMPLATE, TEMPLATES.get(POLYNOMIAL_STORY_TEMPLATE)!]]),
  limits: { stories: {
    values: fc.subarray(stories, { minLength: 1 }), allows: has,
    widen: (a, b) => stories.filter(story => has(story, a) || has(story, b)),
    bad: [undefined, [], [noWholeShare], [stories[0], stories[0]]],
  } },
  read: rows => examples.find(example => rows.length === 1 && example.rows[0] === rows[0]) ?? null,
  space: examples.map(({ rows }) => rows),
  cases: [{ name: "rectangle width and equal sharing", limits: { stories } }],
  smallSpaces: [{ name: "two measured widths", limits: { stories: [stories[0], stories[2]] }, questions: [examples[0].rows, examples[2].rows] }],
  witnesses: [{ limit: "stories", limits: { stories: stories.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "divide a third term", easier: examples[0].rows, harder: examples[1].rows }],
  examples,
  refusedLimits: [{ name: "non-whole sharing", raw: { stories: [noWholeShare] }, problem: "stories must have distinct positive polynomials divided by a monomial; equal shares must be whole" }],
  refusedRows: [{ name: "wrong area unit", rows: [examples[0].rows[0].replace("square centimetres", "cubic centimetres")] }],
};
