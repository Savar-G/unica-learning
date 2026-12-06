import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Question {
  top: number;
  bottom: number;
  target: number;
}
interface Limits {
  bottom: Range;
  target: Range;
}
const bounds = { bottom: { min: 2, max: 12 }, target: { min: 4, max: 24 } };
const factor = ({ bottom, target }: Question) => target / bottom;
const key = (value: number): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value: String(value) }] });
const answer = (q: Question) => key(-q.top * factor(q));
const prompt = ({ top, bottom, target }: Question) => `-${top}/${bottom} = n/${target}, n`;

function list({ bottom, target }: Limits): Question[] {
  const questions: Question[] = [];
  for (let denominator = bottom.min; denominator <= bottom.max; denominator++) {
    for (let next = denominator * 2; next <= target.max; next += denominator) {
      if (next < target.min) continue;
      for (let top = 1; top < denominator; top++) questions.push({ top, bottom: denominator, target: next });
    }
  }
  return questions;
}

export const signedFractionNumerator: Shape<Limits, Question> = {
  id: "frac.signed-numerator",
  version: 1,
  answerKind: "signed-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: q => factor(q) * 100 + q.bottom,
    width: q => prompt(q).length * 10 + answer(q).parts[0].value.length,
  }),
  answer,
  face: q => expressionFace(prompt(q)),
  solveAgain(rows) {
    const text = expressionOf(rows);
    const found = /^-([1-9]\d?)\/([1-9]\d?) = n\/([1-9]\d?), n$/.exec(text ?? "");
    if (!found) return null;
    const [top, bottom, target] = found.slice(1).map(Number);
    if (!within(bottom, bounds.bottom) || !within(target, bounds.target) || top >= bottom || target <= bottom || target % bottom !== 0) return null;
    const result = valueOf(`(-${top}/${bottom}) × ${target}`);
    return result?.bottom === BigInt(1) ? { question: { top, bottom, target }, answer: key(Number(result.top)) } : null;
  },
  steps(q) {
    const by = factor(q);
    const value = answer(q).parts[0].value;
    return [`${q.target} ÷ ${q.bottom} = ${by}`, `(-${q.top}) × ${by} = ${value}`, value].map(text => ({ text, marks: [] }));
  },
};
