import type { Notation } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, wholeNumber, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { coefficient: Range; input: Range }
interface Question { coefficient: number; input: number }

const bounds = { min: 1, max: 9 };
const range = ({ min, max }: Range) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const answer = ({ coefficient, input }: Question) => wholeNumber(input * (input + coefficient));
const digit = (n: number) => ({ kind: "num", text: String(n) } as const);

function notation({ coefficient, input }: Question): Notation {
  const x = { kind: "var", name: "x" } as const;
  return {
    kind: "limit", variable: x, to: digit(input),
    body: { kind: "row", items: [
      { kind: "power", base: x, exponent: digit(2) },
      { kind: "sign", sign: "+" },
      ...(coefficient === 1 ? [] : [digit(coefficient)]),
      x,
    ] },
  };
}

export const polynomialLimit: Shape<Limits, Question> = {
  id: "limit.polynomial-substitution",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { coefficient: bounds, input: bounds }, {}),
    ({ coefficient, input }) => range(coefficient).length * range(input).length,
  ),
  ...smallSpace({
    list: ({ coefficient, input }: Limits) => range(coefficient).flatMap(a => range(input).map(x => ({ coefficient: a, input: x }))),
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ coefficient, input }) => coefficient + input,
    width: question => answer(question).parts[0].value.length,
  }),
  face: question => expressionFace(notation(question)),
  answer,
  solveAgain(rows) {
    const printed = expressionOf(rows);
    const match = printed && /^lim\(x→([1-9])\) x\^2 \+ (?:([2-9]) )?x$/.exec(printed);
    if (!match) return null;
    const [, target, multiple = "1"] = match;
    const value = valueOf(`${target} × ${target} + ${multiple} × ${target}`);
    if (!value || value.bottom !== BigInt(1)) return null;
    return { question: { coefficient: Number(multiple), input: Number(target) }, answer: wholeNumber(String(value.top)) };
  },
  steps(question) {
    const { coefficient, input } = question;
    const value = answer(question).parts[0].value;
    return [`${input} × ${input} + ${coefficient} × ${input} = ${value}`, value]
      .map(text => ({ text, marks: [] }));
  },
};
