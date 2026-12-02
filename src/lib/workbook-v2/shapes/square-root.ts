import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { root: Range }
interface Question { radicand: number }
const ROOT = { min: 0, max: 30 };
const key = (root: number): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value: String(root) }] });
const prompt = (q: Question) => `Square root of ${q.radicand}`;
const answer = (q: Question) => key(Math.sqrt(q.radicand));

export const squareRoot: Shape<Limits, Question> = {
  id: "root.square", version: 1, answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { root: ROOT }, {}), limits => limits.root.max - limits.root.min + 1),
  ...smallSpace({
    list: ({ root }: Limits) => Array.from({ length: root.max - root.min + 1 }, (_, i) => ({ radicand: (root.min + i) ** 2 })),
    item: question => ({ question, answer: answer(question) }), difficulty: q => q.radicand, width: q => prompt(q).length,
  }),
  answer, face: q => expressionFace(prompt(q)),
  steps(q) {
    const root = Math.sqrt(q.radicand);
    return [`${root} × ${root} = ${q.radicand}`, String(root)].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^Square root of (0|[1-9]\d{0,2})$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const radicand = Number(match[1]);
    for (let root = ROOT.min; root <= ROOT.max; root++) {
      if (root * root === radicand) return { question: { radicand }, answer: key(root) };
    }
    return null;
  },
};
