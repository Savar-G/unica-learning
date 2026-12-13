import fc from "fast-check";
import { WORKED_STORY_PAIRS } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const cases = [
  {
    prompt: "2 wooden counters and 1 of the plastic counters weigh 15 g. 1 of the wooden counters and 3 plastic counters weigh 30 g. Find each item's weight.",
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
    prompt: "A stall sold 80 comics and puzzle books last year. Sales of comics rose 10% and sales of puzzle books fell 40%. It sold 63 this year. Find last year's counts.",
    names: ["Comics", "Puzzle books"], units: ["comics", "puzzle books"], values: ["30", "50"],
    equations: ["x + y = 80", "110% of x + 60% of y = 63"],
  },
  {
    prompt: "The supply bin and sorting tray held 20 items altogether. Move 3 from the supply bin to the sorting tray and their counts match. Find the original counts.",
    names: ["Supply bin", "Sorting tray"], units: ["supply bin", "sorting tray"], values: ["13", "7"],
    equations: ["x + y = 20", "x - 3 = y + 3"],
  },
  {
    prompt: "Two orders had the same counts of prints and bookmarks. One cost $14.50 at $2.25 and $1.10 each. The other cost $16.00 at $1.50 and $2.00 each. Find the counts.",
    names: ["Prints", "Bookmarks"], units: ["prints", "bookmarks"], values: ["4", "5"],
    equations: ["2.25x + 1.10y = 14.50", "1.50x + 2.00y = 16.00"],
  },
  {
    prompt: "There are 10 badges and pins in all. There are 2/3 as many badges as pins. Find the counts.",
    names: ["Badges", "Pins"], units: ["badges", "pins"], values: ["4", "6"],
    equations: ["x + y = 10", "x = 2/3 × y"],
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
  refusedLimits: [{ name: "fractional people", raw: { prompts: [impossible] }, problem: "prompts must give distinct two-quantity stories with one whole-number solution for each quantity" }],
  refusedRows: [{ name: "different printed labels", rows: [examples[3].rows[0], examples[3].rows[2], examples[3].rows[1]] }],
};
