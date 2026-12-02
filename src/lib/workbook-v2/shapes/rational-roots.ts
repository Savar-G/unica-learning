import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { denominator: Range; scale: Range }
interface Question { denominator: number; scale: number }
const bounds = { min: 2, max: 9 };
const prompt = (d: number, scale: number) => `${scale * d ** 2}x^2=${scale}, x`;
const key = (d: number): Answer => ({ parts: [{ name: "answer", kind: "quadratic-solutions", value: `-1/${d}, 1/${d}` }] });
function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (let denominator = limits.denominator.min; denominator <= limits.denominator.max; denominator++) {
    for (let scale = limits.scale.min; scale <= limits.scale.max; scale++) {
      questions.push({ denominator, scale });
    }
  }
  return questions;
}

export const rationalRoots: Shape<Limits, Question> = {
  id: "eq.rational-roots", version: 1, answerKind: "quadratic-solutions",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { denominator: bounds, scale: { min: 1, max: 4 } }, {}), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: key(question.denominator) }),
    difficulty: q => q.denominator, width: q => Math.max(prompt(q.denominator, q.scale).length, key(q.denominator).parts[0].value.length) }),
  answer: q => key(q.denominator), face: q => expressionFace(prompt(q.denominator, q.scale)),
  steps({ denominator: d, scale }) {
    return [`-1/${d}`, `1/${d}`].map(x => `${scale * d ** 2} × (${x}) × (${x}) = ${scale}`).concat(key(d).parts[0].value).map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const m = /^([1-9]\d{0,2})x\^2=([1-4]), x$/.exec(expressionOf(rows) ?? "");
    if (!m) return null;
    const coefficient = Number(m[1]), scale = Number(m[2]);
    for (let d = bounds.min; d <= bounds.max; d++) {
      // Clearing the denominator after substituting either root gives this equality.
      if (coefficient === scale * d ** 2) {
        const roots = [-1, 1].map(numerator => `${numerator}/${d}`);
        return {
          question: { denominator: d, scale },
          answer: { parts: [{ name: "answer", kind: "quadratic-solutions", value: roots.join(", ") }] },
        };
      }
    }
    return null;
  },
};
