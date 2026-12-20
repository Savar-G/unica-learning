import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Limits = { h: Range; k: Range; a: Range };
type Question = { h: number; k: number; a: number };
const bounds = { h: { min: -3, max: 3 }, k: { min: -3, max: 3 }, a: { min: 1, max: 3 } };
const signed = (n: number) => n > 0 ? "+" + n : n < 0 ? String(n) : "";
const prompt = ({ h, k, a }: Question) => `Vertex (${h}, ${k}), point (${h + 2}, ${k + 4 * a}); y`;

function makeKey(a: number, b: number, c: number): Answer {
  return { parts: [{ name: "answer", kind: "simplified-expression",
    value: `${a === 1 ? "" : a}x^2${b === 1 ? "+x" : b === -1 ? "-x" : b ? signed(b) + "x" : ""}${signed(c)}` }] };
}

function answer({ h, k, a }: Question): Answer {
  return makeKey(a, -2 * a * h, a * h * h + k);
}

function list({ h, k, a }: Limits): Question[] {
  const questions: Question[] = [];
  for (let x = h.min; x <= h.max; x++) for (let y = k.min; y <= k.max; y++) {
    for (let coefficient = a.min; coefficient <= a.max; coefficient++) questions.push({ h: x, k: y, a: coefficient });
  }
  return questions;
}

export const parabolaFromVertex: Shape<Limits, Question> = {
  id: "parabola.from-vertex",
  version: 1,
  answerKind: "simplified-expression",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list, item: q => ({ question: q, answer: answer(q) }), form: q => String(answer(q).parts[0].value.length),
    difficulty: q => Math.abs(q.h) + Math.abs(q.k) + q.a,
    width: q => 100 * answer(q).parts[0].value.length + prompt(q).length,
  }),
  face: q => expressionFace(prompt(q)),
  answer,
  steps({ h, k, a }) {
    const y = k + 4 * a;
    return [
      `(${y} - (${k})) ÷ 4 = ${a}`, answer({ h, k, a }).parts[0].value,
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const printed = /^Vertex \((-?\d), (-?\d)\), point \((-?\d), (-?\d{1,2})\); y$/.exec(expressionOf(rows) ?? "");
    if (!printed) return null;
    const [h, k, x, y] = printed.slice(1).map(Number);
    if (x - h !== 2 || Math.abs(h) > 3 || Math.abs(k) > 3) return null;
    const a = (y - k) / ((x - h) * (x - h));
    if (!Number.isInteger(a) || a < 1 || a > 3) return null;
    const height = (at: number) => a * (at - h) ** 2 + k;
    const b = (height(1) - height(-1)) / 2;
    return { question: { h, k, a }, answer: makeKey(a, b, height(0)) };
  },
};
