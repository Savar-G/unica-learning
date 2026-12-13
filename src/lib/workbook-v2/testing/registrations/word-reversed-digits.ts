import fc from "fast-check";
import { WORKED_STORY_PAIRS, type Answer } from "../../contract";
import { canonicalJson } from "../../hash";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const controls = [
  { object: "sample card", sum: 5, difference: 9, tens: 2, ones: 3 },
  { object: "sample poster", sum: 8, difference: -18, tens: 5, ones: 3 },
  { object: "sample label", sum: 10, difference: 36, tens: 3, ones: 7 },
  { object: "sample ticket", sum: 11, difference: -45, tens: 8, ones: 3 },
  { object: "sample pass", sum: 12, difference: 18, tens: 5, ones: 7 },
  { object: "sample tile", sum: 6, difference: 36, tens: 1, ones: 5 },
  { object: "sample badge", sum: 10, difference: -72, tens: 9, ones: 1 },
];
const puzzles = controls.map(({ object, sum, difference }) => ({ object, sum, difference }));
const has = (value: unknown, list: unknown): boolean =>
  Array.isArray(list) && list.some(candidate => canonicalJson(candidate) === canonicalJson(value));
const examples = controls.map(({ object, sum, difference, tens, ones }, i) => {
  const order = difference > 0 ? "greater" : "less";
  const rows = [
    `There is a two-digit number on the ${object}. Its digits add up to ${sum}. The reversed number is ${Math.abs(difference)} ${order} than the original. What are the original tens and ones digits?`,
    "Tens digit□", "Ones digit□",
  ];
  const answer: Answer = { parts: [{ name: "blank-1", kind: "digit", value: String(tens) },
    { name: "blank-2", kind: "digit", value: String(ones) }] };
  const steps = [`x + y = ${sum}`, `-9x + 9y = ${difference}`, `x = ${tens}, y = ${ones}`, `${tens}, ${ones}`].map(said);
  return { name: object, rows, answer, steps, widths: { characters: rows[0].length }, features: { puzzles: puzzles[i] } };
});
const bad = { ...puzzles[0], difference: 10 };

export const wordReversedDigitsFacts: ShapeRegistration = {
  id: "word.reversed-digits",
  working: "story-system",
  templates: new Map([[WORKED_STORY_PAIRS, TEMPLATES.get(WORKED_STORY_PAIRS)!]]),
  limits: { puzzles: {
    values: fc.subarray(puzzles, { minLength: 1 }),
    allows: has,
    widen: (a, b) => puzzles.filter(puzzle => has(puzzle, a) || has(puzzle, b)),
    bad: [undefined, [], [bad], [puzzles[0], puzzles[0]]],
  } },
  read: rows => examples.find(example => JSON.stringify(example.rows) === JSON.stringify(rows)) ?? null,
  space: examples.map(example => example.rows),
  cases: [{ name: "greater and lesser reversals", limits: { puzzles } }],
  smallSpaces: [{ name: "two directions", limits: { puzzles: puzzles.slice(0, 2) }, questions: examples.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "puzzles", limits: { puzzles: puzzles.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "greater difference", easier: examples[0].rows, harder: examples[6].rows }],
  examples,
  refusedLimits: [{ name: "difference cannot be ten", raw: { puzzles: [bad] }, problem: "puzzles must have a unique solution with two nonzero digits" }],
  refusedRows: [{ name: "duplicated labels", rows: [examples[0].rows[0], "Tens digit□", "Tens digit□"] }],
};
