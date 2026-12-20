import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Limits = { h: Range; k: Range; window: Range };
type Question = { h: number; k: number; window: number };
const bounds = { h: { min: -2, max: 2 }, k: { min: -3, max: 3 }, window: { min: -2, max: 2 } };
const sign = (n: number) => n === 0 ? "" : n > 0 ? `+${n}` : String(n);
const span = ({ h, window }: Question): [number, number] => [h + window - 1, h + window + 1];
function prompt(q: Question) {
  const [lo, hi] = span(q);
  return `y=(x${sign(-q.h)})^2${sign(q.k)} from x=${lo} to x=${hi}`;
}

const key = (min: number, max: number): Answer => ({ parts: [{ name: "answer", kind: "exact-range", value: `${min}<=y<=${max}` }] });
function answer({ k, window }: Question): Answer {
  const displacement = Math.abs(window);
  return key(k + Math.max(0, displacement - 1) ** 2, k + (displacement + 1) ** 2);
}
function list({ h, k, window }: Limits): Question[] {
  const questions: Question[] = [];
  for (let x = h.min; x <= h.max; x++) for (let y = k.min; y <= k.max; y++) {
    for (let w = window.min; w <= window.max; w++) questions.push({ h: x, k: y, window: w });
  }
  return questions;
}
export const parabolaRestrictedRange: Shape<Limits, Question> = {
  id: "parabola.restricted-range",
  version: 1,
  answerKind: "exact-range",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list, item: q => ({ question: q, answer: answer(q) }), form: q => String(q.window),
    difficulty: q => Math.abs(q.h) + Math.abs(q.k) + Math.abs(q.window),
    width: q => 100 * answer(q).parts[0].value.length + prompt(q).length,
  }),
  face: q => expressionFace(prompt(q)),
  answer,
  steps(q) {
    const [lo, hi] = span(q);
    return [
      `Check the heights at ${lo} and ${hi} and at the vertex when it is in the interval.`,
      answer(q).parts[0].value,
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const printed = /^y=\(x([+-][12])?\)\^2([+-][1-3])? from x=(-?\d) to x=(-?\d)$/.exec(expressionOf(rows) ?? "");
    if (!printed) return null;
    const h = -Number(printed[1] ?? 0) || 0, k = Number(printed[2] ?? 0);
    const [lo, hi] = printed.slice(3).map(Number);
    const window = lo + 1 - h;
    if (hi - lo !== 2 || Math.abs(window) > 2) return null;
    const heights = [lo, hi, ...(lo <= h && h <= hi ? [h] : [])].map(x => (x - h) ** 2 + k);
    return { question: { h, k, window }, answer: key(Math.min(...heights), Math.max(...heights)) };
  },
};
