import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["greatest", "least"] as const;
type Mode = typeof modes[number];
type Limits = { mode: Mode | "any"; rightSide: Range };
type Question = { mode: Mode; coefficient: number; rightSide: number };
const rightSides = { min: 1, max: 17 };
const coefficients = [2, 4];

function list({ mode, rightSide }: Limits): Question[] {
  const questions: Question[] = [];
  for (const form of modes) {
    if (mode !== "any" && mode !== form) continue;
    for (const coefficient of coefficients) {
      const firstOdd = rightSide.min % 2 === 0 ? rightSide.min + 1 : rightSide.min;
      for (let bound = firstOdd; bound <= rightSide.max; bound += 2) questions.push({ mode: form, coefficient, rightSide: bound });
    }
  }
  return questions;
}

const prompt = ({ mode, coefficient, rightSide }: Question) => mode === "greatest"
  ? `Greatest whole number with ${coefficient}x<${rightSide}`
  : `Least whole number with ${coefficient}x>${rightSide}`;
const key = (n: number): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value: String(n) }] });
const valueOf = ({ coefficient, rightSide, mode }: Question) => (
  mode === "greatest" ? Math.floor(rightSide / coefficient) : Math.ceil(rightSide / coefficient)
);
const answer = (q: Question) => key(valueOf(q));

export const integerEndpoint: Shape<Limits, Question> = {
  id: "inequality.integer-endpoint",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { rightSide: rightSides }, { mode: [...modes, "any"] }), limits => list(limits).length),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }),
    difficulty: q => q.coefficient + q.rightSide, width: q => prompt(q).length,
  }),
  face: q => expressionFace(prompt(q)),
  answer,
  steps(q) {
    const boundary = q.rightSide / q.coefficient, value = valueOf(q);
    const gap = q.mode === "greatest" ? `- ${boundary - value}` : `+ ${value - boundary}`;
    return [`${q.rightSide} ÷ ${q.coefficient} = ${boundary}`, `${boundary} ${gap} = ${value}`, String(value)]
      .map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^(Greatest|Least) whole number with ([24])x([<>])([1-9]\d?)$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const [, title, c, sign, b] = match;
    const mode = title === "Greatest" ? "greatest" : "least";
    const coefficient = Number(c), rightSide = Number(b);
    if (!within(rightSide, rightSides) || rightSide % 2 === 0 || (mode === "greatest") !== (sign === "<")) return null;
    const whole = Array.from({ length: 10 }, (_, x) => x);
    const number = mode === "greatest" ? whole.findLast(x => coefficient * x < rightSide) : whole.find(x => coefficient * x > rightSide);
    return number === undefined ? null : { question: { mode, coefficient, rightSide }, answer: key(number) };
  },
};
