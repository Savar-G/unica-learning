import fc from "fast-check";
import { WORKED_STORY_PAIRS } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const cases = [
  {
    prompt: "One bag of 2 wooden counters and 1 of the plastic counters weighs 15 grams. Another bag containing 1 of the wooden counters and 3 plastic counters weighs 30 grams. How much does one of each weigh?",
    names: ["Wooden counters (g)", "Plastic counters (g)"], units: ["g", "g"], values: ["3", "9"],
    equations: ["2x + y = 15", "x + 3y = 30"],
  },
  {
    prompt: "There are 12 hikers and cyclists altogether. There are 2 more hikers than cyclists. How many are there of each kind?",
    names: ["Hikers", "Cyclists"], units: ["hikers", "cyclists"], values: ["7", "5"],
    equations: ["x + y = 12", "x - y = 2"],
  },
  {
    prompt: "A tin and its flour weigh 114 grams. After one half of the flour is used, the tin and the rest weigh 75 grams. Find the weights of the tin and all the flour before any was used.",
    names: ["Tin (g)", "Flour (g)"], units: ["g", "g"], values: ["36", "78"],
    equations: ["x + y = 114", "2x + y = 150"],
  },
  {
    prompt: "A club has 60 comics and puzzle books. It donates 25% of the comics and 50% of the puzzle books, for 25 items. How many of each kind did it have before the donation?",
    names: ["Comics", "Puzzle books"], units: ["comics", "puzzle books"], values: ["20", "40"],
    equations: ["x + y = 60", "25% of x + 50% of y = 25"],
  },
  {
    prompt: "A stall sold 80 comics and puzzle books last year. This year its sales of comics rose by 10% and sales of puzzle books fell by 40%. This year it sold 63 items. How many of each kind did it sell last year?",
    names: ["Comics", "Puzzle books"], units: ["comics", "puzzle books"], values: ["30", "50"],
    equations: ["x + y = 80", "110% of x + 60% of y = 63"],
  },
];
const examples = cases.map(({ prompt, names, units, values, equations }, i) => ({
  name: `two quantities ${i + 1}`,
  rows: [prompt, ...names.map(name => name + "□")],
  answer: { parts: units.map((unit, index) => ({ name: `blank-${index + 1}`, kind: "quantity" as const, value: values[index], unit })) },
  steps: ["Let x be the first quantity and y the second.", ...equations, `x = ${values[0]}, y = ${values[1]}`,
    `${values[0]} ${units[0]}, ${values[1]} ${units[1]}`].map(said),
  features: { prompts: prompt }, widths: { characters: prompt.length },
}));
const prompts = cases.map(row => row.prompt);
const contains = (value: unknown, list: unknown) => Array.isArray(list) && list.includes(value);
const impossible = prompts[1].replace("12 hikers", "13 hikers");

export const wordTwoEquationsFacts: ShapeRegistration = {
  id: "word.two-equations",
  working: "story-system",
  templates: new Map([[WORKED_STORY_PAIRS, TEMPLATES.get(WORKED_STORY_PAIRS)!]]),
  limits: { prompts: {
    values: fc.subarray(prompts, { minLength: 1 }), allows: contains,
    widen: (a, b) => prompts.filter(prompt => contains(prompt, a) || contains(prompt, b)),
    bad: [undefined, [], [impossible], [prompts[0], prompts[0]]],
  } },
  read: rows => examples.find(example => rows.length === 3 && rows.every((line, i) => line === example.rows[i])) ?? null,
  space: examples.map(example => example.rows),
  cases: [{ name: "weights, differences, containers, and percentages", limits: { prompts } }],
  smallSpaces: [{ name: "two contexts", limits: { prompts: prompts.slice(0, 2) }, questions: examples.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "prompts", limits: { prompts: prompts.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "a change in percent", easier: examples[1].rows, harder: examples[4].rows }],
  examples,
  refusedLimits: [{ name: "fractional people", raw: { prompts: [impossible] }, problem: "use distinct two-quantity stories with one whole-number solution for each quantity" }],
  refusedRows: [{ name: "different printed labels", rows: [examples[3].rows[0], examples[3].rows[2], examples[3].rows[1]] }],
};
