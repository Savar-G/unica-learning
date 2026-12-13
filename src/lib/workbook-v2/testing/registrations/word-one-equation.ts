import fc from "fast-check";
import type { Answer } from "../../contract";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const fixtures = [
  { puzzle: { change: 7, total: 18 }, value: "11", start: "start with a number x", direction: "add",
    work: ["x + 7 = 18", "18 - 7 = 11"] },
  { puzzle: { change: -9, total: 16 }, value: "25", start: "start with a number x", direction: "subtract",
    work: ["x - 9 = 16", "16 + 9 = 25"] },
  { puzzle: { change: 4, total: 15, operation: "divide", by: 3 }, value: "33", start: "divide x by 3", direction: "add",
    work: ["x ÷ 3 + 4 = 15", "15 - 4 = 11", "11 × 3 = 33"] },
  { puzzle: { change: -5, total: 16, operation: "multiply", by: 7 }, value: "3", start: "multiply x by 7", direction: "subtract",
    work: ["7x - 5 = 16", "16 + 5 = 21", "21 ÷ 7 = 3"] },
  { puzzle: { change: -4, total: 9, operation: "divide", by: 2 }, value: "26", start: "divide x by 2", direction: "subtract",
    work: ["x ÷ 2 - 4 = 9", "9 + 4 = 13", "13 × 2 = 26"] },
  { puzzle: { change: 3, total: 19, operation: "multiply", by: 4 }, value: "4", start: "multiply x by 4", direction: "add",
    work: ["4x + 3 = 19", "19 - 3 = 16", "16 ÷ 4 = 4"] },
  { puzzle: { change: 12, total: 73 }, value: "61", start: "start with a number x", direction: "add",
    work: ["x + 12 = 73", "73 - 12 = 61"] },
];
const puzzles = fixtures.map(({ puzzle }) => puzzle);
const examples = fixtures.map(({ puzzle, value, start, direction, work }) => {
  const rows = [`I ${start}. Then I ${direction} ${Math.abs(puzzle.change)}. The result is ${puzzle.total}. What is x?□`];
  const answer: Answer = { parts: [{ name: "x", kind: "fraction", value }] };
  return { name: `${start}, then ${direction}`, rows, answer, steps: [...work, value].map(said),
    features: { puzzles: puzzle }, widths: { characters: value.length } };
});
const contains = (value: unknown, list: unknown): boolean =>
  Array.isArray(list) && list.some(puzzle => JSON.stringify(value) === JSON.stringify(puzzle));

export const wordOneEquationFacts: ShapeRegistration = {
  id: "word.one-equation",
  working: "fraction-equations",
  limits: { puzzles: {
    values: fc.subarray(puzzles, { minLength: 1 }),
    allows: contains,
    widen: (a, b) => puzzles.filter(puzzle => contains(puzzle, a) || contains(puzzle, b)),
    bad: [undefined, [], [puzzles[0], puzzles[0]], [{ change: 8, total: 19, operation: "multiply", by: 2 }]],
  } },
  read: rows => examples.find(example => rows.length === 1 && example.rows[0] === rows[0]) ?? null,
  space: examples.map(({ rows }) => rows),
  cases: [{ name: "one- and two-step puzzles", limits: { puzzles } }],
  smallSpaces: [{ name: "add or subtract", limits: { puzzles: puzzles.slice(0, 2) }, questions: examples.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "puzzles", limits: { puzzles: puzzles.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "undo a division after subtraction", easier: examples[0].rows, harder: examples[2].rows }],
  examples,
  refusedLimits: [{ name: "non-whole solution", raw: { puzzles: [{ change: 8, total: 19, operation: "multiply", by: 2 }] },
    problem: "puzzles must each have one whole-number solution from 1 to 99" }],
  refusedRows: [{ name: "zero division", rows: [examples[2].rows[0].replace("by 3", "by 0")] }],
};
