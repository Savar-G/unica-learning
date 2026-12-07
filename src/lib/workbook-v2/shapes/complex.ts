import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { real: Range; imaginary: Range }
interface Question { real: number; imaginary: number }
const bounds = { min: 2, max: 9 };
const prompt = (q: Question) => `(${q.real}+${q.imaginary}i) × i`;
const key = (real: number, imaginary: number): Answer => ({ parts: [{ name: "answer", kind: "complex-number", value: `${real}+${imaginary}i` }] });
const answer = (q: Question) => key(-q.imaginary, q.real);
function list(l: Limits) {
  const questions = [];
  for (let real = l.real.min; real <= l.real.max; real++) {
    for (let imaginary = l.imaginary.min; imaginary <= l.imaginary.max; imaginary++) questions.push({ real, imaginary });
  }
  return questions;
}
export const complexProduct: Shape<Limits, Question> = {
  id: "complex.product", version: 1, answerKind: "complex-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { real: bounds, imaginary: bounds }, {}), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: answer(question) }),
    difficulty: q => q.real + q.imaginary, width: q => prompt(q).length }),
  answer, face: q => expressionFace(prompt(q)),
  steps(q) {
    return [`${q.imaginary} × (-1) = ${-q.imaginary}`, `${q.real} × 1 = ${q.real}`, answer(q).parts[0].value].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const m = /^\(([2-9])\+([2-9])i\) × i$/.exec(expressionOf(rows) ?? "");
    if (!m) return null;
    const real = Number(m[1]), imaginary = Number(m[2]);
    // Check the inverse rotation: multiplying the result by -i restores the original two components.
    for (let x = -9; x <= -2; x++) for (let y = 2; y <= 9; y++) {
      if (y === real && -x === imaginary) return { question: { real, imaginary }, answer: key(x, y) };
    }
    return null;
  },
};
