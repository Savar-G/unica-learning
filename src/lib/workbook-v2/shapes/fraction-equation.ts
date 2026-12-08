import type { Answer, Face } from "../contract";
import { expressionOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { right: Range }
interface Question { right: number }

// With the authored denominators, the positive whole solution is twice the
// right side. Keep both inside the original bound of 15.
const rightSides = { min: 1, max: 7 };
const prompt = (right: number) => `x/3 + x/6 = ${right}, x`;
const key = (value: string): Answer => ({ parts: [{ name: "x", kind: "signed-number", value }] });
const answer = ({ right }: Question) => key(String(2 * right));

export const fractionEquation: Shape<Limits, Question> = {
  id: "eq.fraction",
  version: 1,
  answerKind: "signed-number",
  readLimits: raw =>
    readLimitsThat<Limits>(readLimitFields(raw, { right: rightSides }, {}), ({ right }) => right.max - right.min + 1),
  ...smallSpace({
    list: ({ right }: Limits) => Array.from({ length: right.max - right.min + 1 }, (_, i) => ({ right: right.min + i })),
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ right }) => right,
    width: ({ right }) => prompt(right).length,
  }),
  face: ({ right }): Face => ({ kind: "equation", tokens: [{ text: prompt(right) }, { text: "=" }, { blank: "x" }] }),
  answer,
  steps({ right }) {
    const cleared = 6 * right;
    const x = 2 * right;
    return [`2x + x = ${cleared}`, `3x = ${cleared}`, `${cleared} ÷ 3 = ${x}`, String(x)]
      .map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^x\/3 \+ x\/6 = ([1-9]), x$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const right = Number(match[1]);
    if (!within(right, rightSides)) return null;
    const x = valueOf(`${right} ÷ (1/3 + 1/6)`);
    return x?.bottom === BigInt(1) ? { question: { right }, answer: key(String(x.top)) } : null;
  },
};
