import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { x: Range; y: Range }
interface Question { sum: number; difference: number }
const bounds = { min: -9, max: 9 };
function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (let x = limits.x.min; x <= limits.x.max; x++) {
    for (let y = limits.y.min; y <= limits.y.max; y++) questions.push({ sum: x + y, difference: x - y });
  }
  return questions;
}
const prompt = (q: Question) => `x+y=${q.sum}, x-y=${q.difference}, (x,y)`;
const key = (x: number, y: number): Answer => ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] });
const answer = ({ sum, difference }: Question) => key((sum + difference) / 2, (sum - difference) / 2);
export const equationPair: Shape<Limits, Question> = {
  id: "sys2.solve", version: 1, answerKind: "solution-pair",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { x: bounds, y: bounds }, {}), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: answer(question) }),
    difficulty: q => Math.abs(q.sum) + Math.abs(q.difference),
    width: q => prompt(q).length }),
  answer, face: q => expressionFace(prompt(q)),
  steps(q) {
    const x = (q.sum + q.difference) / 2;
    return [`((${q.sum}) + (${q.difference})) ÷ 2 = ${x}`, `(${q.sum}) - (${x}) = ${q.sum - x}`, answer(q).parts[0].value].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const m = /^x\+y=(0|-?[1-9]\d?), x-y=(0|-?[1-9]\d?), \(x,y\)$/.exec(expressionOf(rows) ?? "");
    if (!m) return null;
    const sum = Number(m[1]), difference = Number(m[2]);
    for (let x = bounds.min; x <= bounds.max; x++) {
      const y = sum - x;
      if (y >= bounds.min && y <= bounds.max && x + y === sum && x - y === difference) return { question: { sum, difference }, answer: key(x, y) };
    }
    return null;
  },
};
