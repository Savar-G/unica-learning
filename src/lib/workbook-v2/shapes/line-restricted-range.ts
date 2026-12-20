import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Limits = { slope: Range; start: Range; intercept: Range };
type Question = { slope: number; start: number; intercept: number };
const bounds = { slope: { min: -3, max: 3 }, start: { min: -3, max: 1 }, intercept: { min: -2, max: 3 } };
const sign = (n: number) => n > 0 ? `+${n}` : n < 0 ? String(n) : "";
const term = (n: number) => n === 1 ? "x" : n === -1 ? "-x" : `${n}x`;
const running = (q: Question) => `y=${term(q.slope)}${sign(q.intercept)} from x=${q.start} to x=${q.start + 3}`;
const key = (min: number, max: number): Answer => ({ parts: [{ kind: "exact-range", name: "answer", value: `${min}<=y<=${max}` }] });

function answer({ slope, start, intercept }: Question): Answer {
  const atStart = start * slope + intercept, atEnd = atStart + 3 * slope;
  return key(Math.min(atStart, atEnd), Math.max(atStart, atEnd));
}
function list({ slope, start, intercept }: Limits): Question[] {
  const questions: Question[] = [];
  for (let m = slope.min; m <= slope.max; m++) {
    if (m === 0) continue;
    for (let x = start.min; x <= start.max; x++) for (let b = intercept.min; b <= intercept.max; b++) {
      questions.push({ slope: m, start: x, intercept: b });
    }
  }
  return questions;
}

export const lineOutputRange: Shape<Limits, Question> = {
  id: "line.restricted-range", version: 1, answerKind: "exact-range",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list, item: q => ({ question: q, answer: answer(q) }), form: q => String(answer(q).parts[0].value.length),
    difficulty: q => Math.abs(q.slope) + Math.abs(q.intercept), width: q => 100 * answer(q).parts[0].value.length + running(q).length,
  }),
  face: q => expressionFace(running(q)),
  answer,
  steps(q) {
    const first = q.start * q.slope + q.intercept, last = (q.start + 3) * q.slope + q.intercept;
    return [`The end values of y are ${first} and ${last}.`, answer(q).parts[0].value].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const found = /^y=(-?[23]?)x([+-][1-3])? from x=(-?[1-3]|0) to x=([0-4])$/.exec(expressionOf(rows) ?? "");
    if (!found) return null;
    const slope = found[1] === "-" ? -1 : Number(found[1] || 1), intercept = Number(found[2] ?? 0);
    const start = Number(found[3]), end = Number(found[4]);
    if (end !== start + 3 || start > 1 || intercept < -2) return null;
    const q = { slope, start, intercept };
    const ys = [start, start + 1, start + 2, end].map(x => intercept + x * slope).sort((a, b) => a - b);
    return { question: q, answer: key(ys[0], ys[3]) };
  },
};
