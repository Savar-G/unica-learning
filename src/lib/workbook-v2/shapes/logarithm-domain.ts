import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { base: Range; shift: Range }
interface Question { base: number; shift: number }

const bases = { min: 2, max: 8 };
const shifts = { min: 1, max: 9 };
const values = ({ min, max }: Range) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const key = (shift: number): Answer => ({
  parts: [{ name: "answer", kind: "linear-inequality", value: `x>${shift}` }],
});
const prompt = ({ base, shift }: Question) => `Domain of log base ${base} of (x - ${shift})`;

export const logarithmDomain: Shape<Limits, Question> = {
  id: "log.domain",
  version: 1,
  answerKind: "linear-inequality",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { base: bases, shift: shifts }, {}),
    ({ base, shift }) => values(base).length * values(shift).length,
  ),
  ...smallSpace({
    list: ({ base, shift }: Limits) => values(base).flatMap(b => values(shift).map(c => ({ base: b, shift: c }))),
    item: question => ({ question, answer: key(question.shift) }),
    difficulty: ({ shift }) => shift,
    width: question => prompt(question).length,
  }),
  face: question => expressionFace(prompt(question)),
  answer: ({ shift }) => key(shift),
  solveAgain(rows) {
    const printed = expressionOf(rows);
    const match = printed && /^Domain of log base ([2-8]) of \(x - ([1-9])\)$/.exec(printed);
    if (!match) return null;
    const base = Number(match[1]), shift = Number(match[2]);
    // The argument reaches zero at the shift and increases with x.
    return { question: { base, shift }, answer: key(shift) };
  },
  steps({ shift }) {
    return [`x - ${shift} > 0`, `x>${shift}`].map(text => ({ text, marks: [] }));
  },
};
