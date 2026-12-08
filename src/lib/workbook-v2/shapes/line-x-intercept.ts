import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { start: Range; run: Range; tail: Range }
interface Question { start: number; run: number; tail: number }

const starts = { min: 1, max: 4 };
const runs = { min: 2, max: 4 };
const tails = { min: 1, max: 4 };

function list({ start, run, tail }: Limits): Question[] {
  const questions: Question[] = [];
  for (let x = start.min; x <= start.max; x++) {
    for (let dx = run.min; dx <= run.max; dx++) {
      for (let y = tail.min; y <= tail.max; y++) {
        questions.push({ start: x, run: dx, tail: y });
      }
    }
  }
  return questions;
}

const prompt = ({ start, run, tail }: Question) =>
  `x-intercept point, (${start},${tail + run}),(${start + run},${tail})`;

const key = (x: number): Answer => ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, 0)` }] });
const answer = ({ start, run, tail }: Question) => key(start + run + tail);

export const lineXIntercept: Shape<Limits, Question> = {
  id: "line.x-intercept",
  version: 1,
  answerKind: "solution-pair",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { start: starts, run: runs, tail: tails }, {}),
    limits => list(limits).length,
  ),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ start, run, tail }) => start + run + tail,
    width: question => prompt(question).length,
  }),
  face: question => expressionFace(prompt(question)),
  answer,
  steps({ start, run, tail }) {
    const x2 = start + run;
    const y1 = tail + run;
    const xIntercept = x2 + tail;
    return [
      `(${tail} - ${y1}) ÷ (${x2} - ${start}) = -1`,
      `${y1} - (-1) × ${start} = ${xIntercept}`,
      `-1 × ${xIntercept} + ${xIntercept} = 0`,
      `(${xIntercept}, 0)`,
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^x-intercept point, \(([1-4]),([3-8])\),\(([3-8]),([1-4])\)$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const [x1, y1, x2, y2] = match.slice(1).map(Number);
    const run = x2 - x1;
    if (run < runs.min || run > runs.max || y1 - y2 !== run) return null;
    // Solve y=0 directly by interpolating between the two printed points.
    const intercept = (x1 * y2 - x2 * y1) / (y2 - y1);
    return { question: { start: x1, run, tail: y2 }, answer: key(intercept) };
  },
};
