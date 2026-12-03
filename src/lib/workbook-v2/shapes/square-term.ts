import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits {
  half: Range;
}
interface Question {
  coefficient: number;
}
const bounds = { min: 1, max: 12 };
const prompt = ({ coefficient }: Question) => `Perfect square x^2+${coefficient}x+c, c`;
const key = (n: number): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value: String(n) }] });
const answer = ({ coefficient }: Question) => key((coefficient / 2) ** 2);
export const squareTerm: Shape<Limits, Question> = {
  id: "quadratic.square-term",
  version: 1,
  answerKind: "whole-number",
  readLimits: (raw) =>
    readLimitsThat<Limits>(readLimitFields(raw, { half: bounds }, {}), ({ half }) => half.max - half.min + 1),
  ...smallSpace({
    list: ({ half }: Limits) =>
      Array.from({ length: half.max - half.min + 1 }, (_, i) => ({ coefficient: 2 * (half.min + i) })),
    item: (question) => ({ question, answer: answer(question) }),
    difficulty: (q) => q.coefficient,
    width: (q) => Math.max(prompt(q).length, answer(q).parts[0].value.length),
  }),
  answer,
  face: (q) => expressionFace(prompt(q)),
  steps({ coefficient }) {
    const half = coefficient / 2;
    return [`${coefficient} ÷ 2 = ${half}`, `${half} × ${half} = ${half * half}`, String(half * half)].map(
      (text) => ({ text, marks: [] }),
    );
  },
  solveAgain(rows) {
    const match = /^Perfect square x\^2\+([1-9]\d?)x\+c, c$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const coefficient = Number(match[1]);
    for (let h = bounds.min; h <= bounds.max; h++) {
      if (h + h === coefficient) return { question: { coefficient }, answer: key(h * h) };
    }
    return null;
  },
};
