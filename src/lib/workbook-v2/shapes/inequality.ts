import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { boundary: Range }
interface Question { boundary: number; negative: boolean; inclusive: boolean }
const bounds = { min: -9, max: 9 };
function list({ boundary }: Limits): Question[] {
  const all = [];
  for (let n = boundary.min; n <= boundary.max; n++) {
    for (const negative of [false, true]) for (const inclusive of [false, true]) all.push({ boundary: n, negative, inclusive });
  }
  return all;
}
const coefficient = (q: Question) => q.negative ? -2 : 2;
const sign = (q: Question) => q.inclusive ? "<=" : "<";
const prompt = (q: Question) => `${coefficient(q)}x + 3 ${sign(q)} ${coefficient(q) * q.boundary + 3}`;
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "linear-inequality", value }] });
const answer = (q: Question) => key(`x${q.negative ? ">" : "<"}${q.inclusive ? "=" : ""}${q.boundary}`);

export const inequality: Shape<Limits, Question> = {
  id: "ineq.linear", version: 1, answerKind: "linear-inequality",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { boundary: bounds }, {}), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: answer(question) }),
    difficulty: q => Math.abs(q.boundary) + Number(q.negative) * 10, width: q => prompt(q).length }),
  answer, face: q => expressionFace(prompt(q)),
  steps(q) {
    const a = coefficient(q), rhs = a * q.boundary + 3;
    return [`(${rhs} - 3) ÷ (${a}) = ${q.boundary}`, answer(q).parts[0].value].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const m = /^(-?2)x \+ 3 (<|<=) (0|-?[1-9]\d?)$/.exec(expressionOf(rows) ?? "");
    if (!m) return null;
    const a = Number(m[1]), rhs = Number(m[3]);
    // Find the point of equality, then substitute the next integer to determine the correct side.
    for (let n = bounds.min; n <= bounds.max; n++) {
      if (a * n + 3 !== rhs) continue;
      const above = a * (n + 1) + 3 < rhs;
      return { question: { boundary: n, negative: a < 0, inclusive: m[2] === "<=" },
        answer: key(`x${above ? ">" : "<"}${m[2].slice(1)}${n}`) };
    }
    return null;
  },
};
