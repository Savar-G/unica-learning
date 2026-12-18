import type { Step } from "../contract";
import { expressionFace, fractionAnswer, fractionText, gcd, smallestCommonPrime, stackedFraction } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Item, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const BOTTOM: Range = { min: 4, max: 100 };
const FACTOR: Range = { min: 2, max: 50 };

export interface ReduceLimits { bottom: Range; factor: Range }
export interface ReduceQuestion { top: number; bottom: number }

const line = (text: string): Step => ({ text, marks: [] });
const reduced = ({ top, bottom }: ReduceQuestion) => fractionText(top / gcd(top, bottom), bottom / gcd(top, bottom));
const answerOf = (q: ReduceQuestion) => fractionAnswer("fraction", reduced(q));

function list({ bottom, factor }: ReduceLimits): ReduceQuestion[] {
  const out: ReduceQuestion[] = [];
  for (let b = bottom.min; b <= bottom.max; b++) for (let top = 2; top < b; top++) if (within(gcd(top, b), factor)) out.push({ top, bottom: b });
  return out;
}

function reduceShape(id: string, steps: (q: ReduceQuestion) => Step[]): Shape<ReduceLimits, ReduceQuestion> {
  return {
    id,
    version: 2,
    answerKind: "fraction",
    readLimits: (raw) => readLimitsThat<ReduceLimits>(readLimitFields(raw, { bottom: BOTTOM, factor: FACTOR }, {}), (l) => list(l).length),
    ...smallSpace({
      list,
      item: (question): Item<ReduceQuestion> => ({ question, answer: answerOf(question) }),
      difficulty: (q) => gcd(q.top, q.bottom) * 1000 + q.bottom,
      width: (q) => fractionText(q.top, q.bottom).length,
    }),
    answer: answerOf,
    solveAgain(rows) {
      const found = /^([1-9]\d*)[\/⁄]([1-9]\d*)$/.exec(expressionOf(rows) ?? "");
      const [top, bottom] = found ? [Number(found[1]), Number(found[2])] : [0, 0];
      if (!found || !within(bottom, BOTTOM) || top >= bottom) return null;
      const value = valueOf(found[0]), text = value && simplestOf(value);
      if (!text || !value || value.bottom === BigInt(bottom) || !within(bottom / Number(value.bottom), FACTOR)) return null;
      return { question: { top, bottom }, answer: fractionAnswer("fraction", text) };
    },
    steps,
    face: ({ top, bottom }) => expressionFace(stackedFraction(top, bottom)),
  };
}

export const reduce = reduceShape("frac.reduce", ({ top, bottom }) => {
  const out: Step[] = [];
  let [t, b] = [top, bottom];
  for (let p = smallestCommonPrime(t, b); p !== null; p = smallestCommonPrime(t, b)) {
    out.push(line(`${fractionText(t, b)} = ${fractionText(t / p, b / p)}`));
    [t, b] = [t / p, b / p];
  }
  return [...out, line(fractionText(t, b))];
});

export const reduceOnce = reduceShape("frac.reduce-once", (q) => {
  const factor = gcd(q.top, q.bottom);
  const [top, bottom] = [q.top / factor, q.bottom / factor];
  return [line(`${q.top} ÷ ${factor} = ${top}`), line(`${q.bottom} ÷ ${factor} = ${bottom}`), line(`${fractionText(q.top, q.bottom)} = ${fractionText(top, bottom)}`), line(fractionText(top, bottom))];
});
