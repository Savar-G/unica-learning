import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { rightSide: Range }
interface Question { coefficient: number; rightSide: number }

const rightSides = { min: 1, max: 17 };
const coefficients = [2, 4];

function list({ rightSide }: Limits): Question[] {
  const questions: Question[] = [];
  for (const coefficient of coefficients) {
    // Odd right sides keep the boundary nonintegral and give exact terminating quotients.
    const firstOdd = rightSide.min % 2 === 0 ? rightSide.min + 1 : rightSide.min;
    for (let bound = firstOdd; bound <= rightSide.max; bound += 2) questions.push({ coefficient, rightSide: bound });
  }
  return questions;
}

const prompt = ({ coefficient, rightSide }: Question) => `Greatest integer with ${coefficient}x<${rightSide}`;
const key = (value: number): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value: String(value) }] });
const answer = ({ coefficient, rightSide }: Question): Answer => key(Math.floor(rightSide / coefficient));

export const inequalityGreatestInteger: Shape<Limits, Question> = {
  id: "inequality.greatest-integer",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { rightSide: rightSides }, {}), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ coefficient, rightSide }) => coefficient + rightSide,
    width: question => prompt(question).length,
  }),
  face: question => expressionFace(prompt(question)),
  answer,
  steps({ coefficient, rightSide }) {
    const boundary = rightSide / coefficient;
    const greatest = Math.floor(boundary);
    return [`${rightSide} ÷ ${coefficient} = ${boundary}`, `${boundary} - ${boundary - greatest} = ${greatest}`, String(greatest)]
      .map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^Greatest integer with ([24])x<([1-9]\d?)$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const coefficient = Number(match[1]), rightSide = Number(match[2]);
    if (!within(rightSide, rightSides) || rightSide % 2 === 0) return null;
    // Test consecutive integers against the printed inequality until the next fails.
    let value = 0;
    while (coefficient * (value + 1) < rightSide) value++;
    return { question: { coefficient, rightSide }, answer: key(value) };
  },
};
