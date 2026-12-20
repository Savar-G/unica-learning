import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Limits = { h: Range; k: Range; domainOffset: Range };
type Question = { h: number; k: number; domainOffset: number };
const bounds = { h: { min: -2, max: 2 }, k: { min: -3, max: 3 }, domainOffset: { min: -2, max: 2 } };
const sign = (n: number) => n === 0 ? "" : n > 0 ? `+${n}` : String(n);
const span = ({ h, domainOffset }: Question): [number, number] => [h + domainOffset - 1, h + domainOffset + 1];
function prompt(q: Question) {
  const [lo, hi] = span(q);
  return `y=(x${sign(-q.h)})^2${sign(q.k)} from x=${lo} to x=${hi}`;
}

const key = (min: number, max: number): Answer => ({ parts: [{ name: "answer", kind: "exact-range", value: `${min}<=y<=${max}` }] });
function answer({ k, domainOffset }: Question): Answer {
  const displacement = Math.abs(domainOffset);
  return key(k + Math.max(0, displacement - 1) ** 2, k + (displacement + 1) ** 2);
}
function list({ h, k, domainOffset }: Limits): Question[] {
  const questions: Question[] = [];
  for (let x = h.min; x <= h.max; x++) for (let y = k.min; y <= k.max; y++) {
    for (let w = domainOffset.min; w <= domainOffset.max; w++) questions.push({ h: x, k: y, domainOffset: w });
  }
  return questions;
}
export const parabolaRestrictedRange: Shape<Limits, Question> = {
  id: "parabola.restricted-range",
  version: 1,
  answerKind: "exact-range",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list, item: q => ({ question: q, answer: answer(q) }), form: q => String(q.domainOffset),
    difficulty: q => Math.abs(q.h) + Math.abs(q.k) + Math.abs(q.domainOffset),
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
    const domainOffset = lo + 1 - h;
    if (hi - lo !== 2 || Math.abs(domainOffset) > 2) return null;
    const heights = [lo, hi, ...(lo <= h && h <= hi ? [h] : [])].map(x => (x - h) ** 2 + k);
    return { question: { h, k, domainOffset }, answer: key(Math.min(...heights), Math.max(...heights)) };
  },
};
