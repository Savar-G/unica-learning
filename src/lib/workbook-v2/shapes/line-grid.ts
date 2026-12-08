import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { x: Range; y: Range }
interface Question { rising: number; falling: number }
const bounds = { min: -9, max: 9 };
function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (let x = limits.x.min; x <= limits.x.max; x++) {
    for (let y = limits.y.min; y <= limits.y.max; y++) questions.push({ rising: y - x, falling: y + x });
  }
  return questions;
}
const offset = (n: number) => n === 0 ? "" : n > 0 ? `+${n}` : String(n);
const prompt = (q: Question) => `Graph y=x${offset(q.rising)}, y=-x${offset(q.falling)}; meet at`;
const key = (x: number, y: number): Answer => ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] });
const answer = ({ rising, falling }: Question) => key((falling - rising) / 2, (falling + rising) / 2);

export const lineGrid: Shape<Limits, Question> = {
  id: "graph.line-grid", version: 1, answerKind: "solution-pair",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { x: bounds, y: bounds }, {}), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: answer(question) }),
    difficulty: q => Math.abs(q.rising) + Math.abs(q.falling), width: q => prompt(q).length }),
  answer, face: q => expressionFace(prompt(q)),
  steps({ rising, falling }) {
    const x = (falling - rising) / 2, y = x + rising;
    return [`((${falling}) - (${rising})) ÷ 2 = ${x}`, `(${x}) + (${rising}) = ${y}`, `(${x}, ${y})`].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^Graph y=x([+-][1-9]\d?)?, y=-x([+-][1-9]\d?)?; meet at$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const rising = Number(match[1] ?? 0), falling = Number(match[2] ?? 0);
    for (let x = bounds.min; x <= bounds.max; x++) {
      const y = x + rising;
      if (y === falling - x && y >= bounds.min && y <= bounds.max) return { question: { rising, falling }, answer: key(x, y) };
    }
    return null;
  },
};
