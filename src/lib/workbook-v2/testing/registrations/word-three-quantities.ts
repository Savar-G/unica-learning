import fc from "fast-check";
import { STORY_TRIPLE_TEMPLATE } from "../../contract";
import { canonicalJson } from "../../hash";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const cases = [
  {
    story: { items: ["brass pins", "steel pins", "copper pins"], trials: [
      { amounts: [1, 2, 1], weight: 15 }, { amounts: [2, 1, 1], weight: 13 }, { amounts: [3, 1, 1], weight: 15 },
    ] },
    rows: ["Read each mix in this order: brass pins, steel pins, copper pins. Mixes (1,2,1), (2,1,1) and (3,1,1) weigh 15, 13 and 15 g, respectively. Find each item's weight.",
      "Brass pins (g)□", "Steel pins (g)□", "Copper pins (g)□"],
    values: ["2", "4", "5"], equations: ["x + 2y + z = 15", "2x + y + z = 13", "3x + y + z = 15"],
  },
  {
    story: { items: ["wood beads", "glass beads", "clay beads"], trials: [
      { amounts: [2, 1, 3], weight: 23 }, { amounts: [1, 2, 2], weight: 21 }, { amounts: [2, 3, 0], weight: 21 },
    ] },
    rows: ["Read each mix in this order: wood beads, glass beads, clay beads. Mixes (2,1,3), (1,2,2) and (2,3,0) weigh 23, 21 and 21 g, respectively. Find each item's weight.",
      "Wood beads (g)□", "Glass beads (g)□", "Clay beads (g)□"],
    values: ["3", "5", "4"], equations: ["2x + y + 3z = 23", "x + 2y + 2z = 21", "2x + 3y = 21"],
  },
];
const examples = cases.map(({ story, rows, values, equations }) => ({
  name: story.items[0], rows,
  answer: { parts: values.map((value, i) => ({ name: `blank-${i + 1}`, kind: "quantity" as const, value, unit: "g" })) },
  steps: [...equations, values.map((value, i) => `${"xyz"[i]} = ${value}`).join(", "), values.map(value => value + " g").join(", ")].map(said),
  features: { stories: story }, widths: { characters: rows[0].length },
}));
const stories = cases.map(({ story }) => story);
const has = (value: unknown, list: unknown) => Array.isArray(list) && list.some(item => canonicalJson(item) === canonicalJson(value));
const duplicate = { ...stories[0], items: ["wood beads", "wood beads", "clay beads"] };

export const wordThreeQuantitiesFacts: ShapeRegistration = {
  id: "word.three-quantities",
  working: "story-system",
  templates: new Map([[STORY_TRIPLE_TEMPLATE, TEMPLATES.get(STORY_TRIPLE_TEMPLATE)!]]),
  limits: { stories: {
    values: fc.subarray(stories, { minLength: 1 }), allows: has,
    widen: (a, b) => stories.filter(story => has(story, a) || has(story, b)),
    bad: [undefined, [], [duplicate], [stories[0], stories[0]]],
  } },
  read: rows => examples.find(example => rows.length === example.rows.length && rows.every((row, i) => row === example.rows[i])) ?? null,
  space: examples.map(example => example.rows),
  cases: [{ name: "three weights", limits: { stories } }],
  smallSpaces: [{ name: "two mixtures", limits: { stories }, questions: examples.map(example => example.rows) }],
  witnesses: [{ limit: "stories", limits: { stories: stories.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "a larger total", easier: examples[0].rows, harder: examples[1].rows }],
  examples,
  refusedLimits: [{ name: "duplicated names", raw: { stories: [duplicate] }, problem: "stories need distinct mixtures with three positive whole weights" }],
  refusedRows: [{ name: "missing final caption", rows: examples[0].rows.slice(0, -1) }],
};
