import { expressionFace } from "./fraction";
import { productAnswer, solveProductRows } from "./whole-arithmetic";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const bounds = { a: { min: 10, max: 99 }, base: { min: 2, max: 9 } };
interface Limits { a: Range; base: Range }
interface Question { a: number; b: number }

const answer = ({ a, b }: Question) => productAnswer(a, b);
const item = (question: Question) => ({ question, answer: answer(question) });

function list({ a, base }: Limits): Question[] {
  const questions: Question[] = [];
  for (let left = a.min; left <= a.max; left++) for (let factor = base.min; factor <= base.max; factor++) {
    questions.push({ a: left, b: factor }, { a: left, b: 10 * factor });
  }
  return questions;
}

export const mulLineTenPairs: Shape<Limits, Question> = {
  id: "mul.line-ten-pairs",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list, item,
    difficulty: ({ a, b }) => a * 100 + b,
    width: ({ a, b }) => String(a * b).length * 10 + String(b).length,
  }),
  orderedRuns(limits, items) {
    if (!Number.isSafeInteger(items) || items < 2 || items % 2 !== 0) return [];
    const questions = list(limits);
    const runs: Question[][] = [];
    for (let start = 0; start + items <= questions.length; start += items) {
      runs.push(questions.slice(start, start + items));
    }
    return runs;
  },
  answer,
  solveAgain(rows) {
    const m = rows.length === 1 && /^([1-9]\d) *× *([2-9]|[2-9]0) *=□$/.exec(rows[0]);
    return m ? solveProductRows([m[1], `×${m[2]}`]) : null;
  },
  steps({ a, b }) {
    const result = String(a * b);
    const lines = b < 10 ? [`${a} × ${b} = ${result}`] : [
      `${a} × ${b} = ${a} × ${b / 10} × 10`,
      `${a} × ${b / 10} × 10 = ${a * (b / 10)} × 10`,
      `${a * (b / 10)} × 10 = ${result}`,
    ];
    return [...lines, result].map(text => ({ text, marks: [] }));
  },
  face: ({ a, b }) => expressionFace(`${a} × ${b}`),
};
