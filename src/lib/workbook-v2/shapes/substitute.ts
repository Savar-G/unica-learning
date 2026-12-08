import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { coefficient: Range; input: Range }
interface Question { coefficient: number; input: number }
const COEFFICIENT = { min: 2, max: 9 };
const INPUT = { min: -9, max: 9 };

function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (let coefficient = limits.coefficient.min; coefficient <= limits.coefficient.max; coefficient++) {
    for (let input = limits.input.min; input <= limits.input.max; input++) questions.push({ coefficient, input });
  }
  return questions;
}

const prompt = ({ coefficient, input }: Question) => `For x = ${input}, ${coefficient}x + 1`;
const numericAnswer = (value: number): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value: String(value) }] });
const answer = ({ coefficient, input }: Question) => numericAnswer(coefficient * input + 1);

export const substitute: Shape<Limits, Question> = {
  id: "alg.substitute", version: 1, answerKind: "signed-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { coefficient: COEFFICIENT, input: INPUT }, {}), limits => list(limits).length),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }),
    difficulty: q => Number(q.input < 0) * 1000 + Math.abs(q.input) * 10 + q.coefficient,
    width: q => prompt(q).length,
  }),
  answer,
  face: q => expressionFace(prompt(q)),
  steps(q) {
    const product = q.input * q.coefficient;
    const result = String(product + 1);
    return [`${q.coefficient} × (${q.input}) + 1 = ${product} + 1`, `${product} + 1 = ${result}`, result].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^For x = (0|-?[1-9]), ([2-9])x \+ 1$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const value = valueOf(`${match[2]} × (${match[1]}) + 1`);
    if (!value || value.bottom !== BigInt(1)) return null;
    return { question: { coefficient: Number(match[2]), input: Number(match[1]) }, answer: numericAnswer(Number(value.top)) };
  },
};
