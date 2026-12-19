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
  {
    story: { items: ["paper rings", "steel rings", "wood rings"], trials: [
      { amounts: [1, 2, 1], weight: 19 }, { amounts: [2, 1, 1], weight: 17 }, { amounts: [3, 1, 1], weight: 20 },
    ] },
    rows: ["Read each mix in this order: paper rings, steel rings, wood rings. Mixes (1,2,1), (2,1,1) and (3,1,1) weigh 19, 17 and 20 g, respectively. Find each item's weight.",
      "Paper rings (g)□", "Steel rings (g)□", "Wood rings (g)□"],
    values: ["3", "5", "6"], equations: ["x + 2y + z = 19", "2x + y + z = 17", "3x + y + z = 20"],
  },
  {
    story: { items: ["felt discs", "glass discs", "foam discs"], trials: [
      { amounts: [1, 2, 1], weight: 23 }, { amounts: [2, 1, 1], weight: 21 }, { amounts: [3, 1, 1], weight: 25 },
    ] },
    rows: ["Read each mix in this order: felt discs, glass discs, foam discs. Mixes (1,2,1), (2,1,1) and (3,1,1) weigh 23, 21 and 25 g, respectively. Find each item's weight.",
      "Felt discs (g)□", "Glass discs (g)□", "Foam discs (g)□"],
    values: ["4", "6", "7"], equations: ["x + 2y + z = 23", "2x + y + z = 21", "3x + y + z = 25"],
  },
  {
    story: { items: ["blue clips", "black clips", "white clips"], trials: [
      { amounts: [1, 2, 1], weight: 27 }, { amounts: [2, 1, 1], weight: 25 }, { amounts: [3, 1, 1], weight: 30 },
    ] },
    rows: ["Read each mix in this order: blue clips, black clips, white clips. Mixes (1,2,1), (2,1,1) and (3,1,1) weigh 27, 25 and 30 g, respectively. Find each item's weight.",
      "Blue clips (g)□", "Black clips (g)□", "White clips (g)□"],
    values: ["5", "7", "8"], equations: ["x + 2y + z = 27", "2x + y + z = 25", "3x + y + z = 30"],
  },
  {
    story: { items: ["brass washers", "steel washers", "zinc washers"], trials: [
      { amounts: [1, 2, 1], weight: 31 }, { amounts: [2, 1, 1], weight: 29 }, { amounts: [3, 1, 1], weight: 35 },
    ] },
    rows: ["Read each mix in this order: brass washers, steel washers, zinc washers. Mixes (1,2,1), (2,1,1) and (3,1,1) weigh 31, 29 and 35 g, respectively. Find each item's weight.",
      "Brass washers (g)□", "Steel washers (g)□", "Zinc washers (g)□"],
    values: ["6", "8", "9"], equations: ["x + 2y + z = 31", "2x + y + z = 29", "3x + y + z = 35"],
  },
  {
    story: { items: ["red marbles", "green marbles", "clear marbles"], trials: [
      { amounts: [1, 2, 1], weight: 35 }, { amounts: [2, 1, 1], weight: 33 }, { amounts: [3, 1, 1], weight: 40 },
    ] },
    rows: ["Read each mix in this order: red marbles, green marbles, clear marbles. Mixes (1,2,1), (2,1,1) and (3,1,1) weigh 35, 33 and 40 g, respectively. Find each item's weight.",
      "Red marbles (g)□", "Green marbles (g)□", "Clear marbles (g)□"],
    values: ["7", "9", "10"], equations: ["x + 2y + z = 35", "2x + y + z = 33", "3x + y + z = 40"],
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
  smallSpaces: [{ name: "two mixtures", limits: { stories: stories.slice(0, 2) }, questions: examples.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "stories", limits: { stories: stories.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "a larger total", easier: examples[0].rows, harder: examples[1].rows }],
  examples,
  refusedLimits: [{ name: "duplicated names", raw: { stories: [duplicate] }, problem: "stories need distinct mixtures with three positive whole weights" }],
  refusedRows: [{ name: "missing final caption", rows: examples[0].rows.slice(0, -1) }],
};
