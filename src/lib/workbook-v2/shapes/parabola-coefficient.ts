import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { coefficient: Range; abscissa: Range; slope: Range }
interface Question { x: number; y: number; slope: number; intercept: number }

const coefficients = { min: 1, max: 4 };
const abscissae = { min: 2, max: 4 };
const slopes = { min: 1, max: 3 };
const largestOrdinate = 16;

function list({ coefficient, abscissa, slope }: Limits): Question[] {
  const questions: Question[] = [];
  for (let x = abscissa.min; x <= abscissa.max; x++) {
    for (let a = coefficient.min; a <= coefficient.max; a++) {
      const y = a * x ** 2;
      if (y > largestOrdinate) continue;
      for (let m = slope.min; m <= slope.max; m++) {
        const intercept = y - m * x;
        if (intercept > 0) questions.push({ x, y, slope: m, intercept });
      }
    }
  }
  return questions;
}

function prompt({ x, y, slope, intercept }: Question): string {
  const linearTerm = slope === 1 ? "x" : `${slope}x`;
  return `(${x},${y}) on y=ax^2, y=${linearTerm}+${intercept}. a`;
}

function key(value: number): Answer {
  return { parts: [{ name: "answer", kind: "signed-number", value: String(value) }] };
}

const answer = ({ x, y }: Question): Answer => key(y / x ** 2);

export const parabolaCoefficient: Shape<Limits, Question> = {
  id: "parabola.coefficient",
  version: 1,
  answerKind: "signed-number",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { coefficient: coefficients, abscissa: abscissae, slope: slopes }, {}),
    limits => list(limits).length,
  ),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    width: question => prompt(question).length,
    difficulty: ({ x, y }) => x + y,
  }),
  face: question => expressionFace(prompt(question)),
  answer,
  steps({ x, y }) {
    const square = x ** 2;
    const a = y / square;
    return [`${x} × ${x} = ${square}`, `${y} ÷ ${square} = ${a}`, String(a)]
      .map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^\(([2-4]),([1-9]\d?)\) on y=ax\^2, y=([23]?)x\+([1-9]\d?)\. a$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const [, printedX, printedY, printedSlope, printedIntercept] = match;
    const x = Number(printedX), y = Number(printedY);
    const slope = Number(printedSlope || 1), intercept = Number(printedIntercept);
    if (y > largestOrdinate || slope * x + intercept !== y) return null;
    // Check each allowed coefficient by substituting it into the printed parabola.
    for (let a = coefficients.min; a <= coefficients.max; a++) {
      if (a * x * x === y) return { question: { x, y, slope, intercept }, answer: key(a) };
    }
    return null;
  },
};
