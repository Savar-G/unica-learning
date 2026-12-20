import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Limits = { start: Range };
type Question = { start: number };
const starts = { min: -4, max: 5 };
const prompt = (n: number) => `${2 * n + 1}<2x+1<=${2 * n + 9}, x`;
const key = (lower: number, upper: number): Answer => ({
  parts: [{ name: "answer", kind: "linear-inequality", value: `${lower}<x<=${upper}` }],
});
const answer = ({ start }: Question) => key(start, start + 4);

export const chainedRange: Shape<Limits, Question> = {
  id: "inequality.chained-range", version: 1, answerKind: "linear-inequality",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { start: starts }, {}), limits => limits.start.max - limits.start.min + 1),
  ...smallSpace({
    list: ({ start }: Limits) => Array.from({ length: start.max - start.min + 1 }, (_, i) => ({ start: start.min + i })),
    item: question => ({ question, answer: answer(question) }),
    width: q => prompt(q.start).length,
    difficulty: q => Math.abs(q.start),
  }),
  face({ start }) {
    const face = expressionFace(prompt(start));
    return face.kind === "equation" ? { ...face, numberLine: { min: start - 2, max: start + 6 } } : face;
  },
  answer,
  steps({ start }) {
    return [
      { text: `Subtract 1 throughout to get ${2 * start}<2x<=${2 * start + 8}.`, marks: [] },
      { text: answer({ start }).parts[0].value, marks: [] },
    ];
  },
  solveAgain(rows) {
    const match = /^(-?\d+)<2x\+1<=(-?\d+), x$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const [, first, last] = match;
    const lower = (Number(first) - 1) / 2, upper = (Number(last) - 1) / 2;
    if (!Number.isInteger(lower) || lower < starts.min || lower > starts.max ||
        upper !== lower + 4 || prompt(lower) !== expressionOf(rows)) return null;
    return { question: { start: lower }, answer: key(lower, upper) };
  },
};
