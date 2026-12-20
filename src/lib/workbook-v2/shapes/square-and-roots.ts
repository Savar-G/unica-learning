import { answerLine, type Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Limits = { base: Range };
type Question = { base: number };
const bounds = { min: 2, max: 20 };
const key = (square: number, root: number): Answer => ({
  parts: [{ name: "answer", kind: "square-and-roots", value: `${square}, ±${root}` }],
});
const prompt = ({ base }: Question) => `Square ${base} and give both roots`;
const answer = ({ base }: Question) => key(base ** 2, base);

export const squareAndRoots: Shape<Limits, Question> = {
  id: "root.square-and-roots", version: 1, answerKind: "square-and-roots",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { base: bounds }, {}), limits => limits.base.max - limits.base.min + 1),
  ...smallSpace({
    list: ({ base }: Limits) => Array.from({ length: base.max - base.min + 1 }, (_, i) => ({ base: base.min + i })),
    item: question => ({ question, answer: answer(question) }),
    difficulty: q => q.base, width: q => q.base,
  }),
  face: q => expressionFace(prompt(q)),
  answer,
  steps({ base }) {
    return [
      { text: `${base} × ${base} = ${base ** 2}`, marks: [] },
      { text: `(-${base}) × (-${base}) = ${base ** 2}`, marks: [] },
      { text: answerLine(answer({ base })), marks: [] },
    ];
  },
  solveAgain(rows) {
    const match = /^Square ([1-9]\d?) and give both roots$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const base = Number(match[1]);
    if (base < bounds.min || base > bounds.max) return null;
    const square = base * base;
    return { question: { base }, answer: key(square, Math.sqrt(square)) };
  },
};
