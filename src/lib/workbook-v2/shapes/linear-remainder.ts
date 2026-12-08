import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits {
  roots: Range;
  slope: Range;
  constant: Range;
  remainderMagnitude: Range;
}

interface Question {
  h: number;
  k: number;
  slope: number;
  constant: number;
}

const bounds = {
  roots: { min: -5, max: 5 },
  slope: { min: -9, max: 9 },
  constant: { min: -9, max: 9 },
  remainderMagnitude: { min: 1, max: 20 },
};

const signed = (n: number) => n < 0 ? String(n) : `+${n}`;
const factor = (root: number) => root === 0 ? "x" : `(x${signed(-root)})`;
const valueAt = (q: Question, x: number) => q.slope * x + q.constant;
const prompt = (q: Question) => `${factor(q.h)}${factor(q.k)};R(${q.h})=${valueAt(q, q.h)},R(${q.k})=${valueAt(q, q.k)}`;
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function answer({ slope, constant }: Question): Answer {
  if (slope === 0) return key(String(constant));
  const linear = slope === 1 ? "x" : slope === -1 ? "-x" : `${slope}x`;
  return key(linear + (constant === 0 ? "" : signed(constant)));
}

function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (let h = limits.roots.min; h < limits.roots.max; h++) {
    for (let k = h + 1; k <= limits.roots.max; k++) {
      for (let slope = limits.slope.min; slope <= limits.slope.max; slope++) {
        for (let constant = limits.constant.min; constant <= limits.constant.max; constant++) {
          const q = { h, k, slope, constant };
          if (within(Math.abs(valueAt(q, h)), limits.remainderMagnitude) &&
              within(Math.abs(valueAt(q, k)), limits.remainderMagnitude)) questions.push(q);
        }
      }
    }
  }
  return questions;
}

function solveAgain(rows: readonly string[]) {
  const text = expressionOf(rows);
  if (!text) return null;
  const printed = /^(x|\(x[+-][1-5]\))(x|\(x[+-][1-5]\));R\((-?[1-5]|0)\)=(-?[1-9]\d?),R\((-?[1-5]|0)\)=(-?[1-9]\d?)$/.exec(text);
  if (!printed) return null;
  const [, firstFactor, secondFactor, firstRoot, firstValue, secondRoot, secondValue] = printed;
  const [h, y1, k, y2] = [firstRoot, firstValue, secondRoot, secondValue].map(Number);
  const rootOf = (term: string) => term === "x" ? 0 : -Number(term.slice(2, -1));
  if (h >= k || rootOf(firstFactor) !== h || rootOf(secondFactor) !== k ||
      !within(Math.abs(y1), bounds.remainderMagnitude) || !within(Math.abs(y2), bounds.remainderMagnitude)) return null;
  // Lagrange interpolation gives (y2(x-h) - y1(x-k)) / (k-h).
  const slope = (y2 - y1) / (k - h);
  const constant = (y1 * k - y2 * h) / (k - h);
  if (!Number.isInteger(slope) || !within(slope, bounds.slope) ||
      !Number.isInteger(constant) || !within(constant, bounds.constant)) return null;
  const terms = slope ? [String(slope).replace(/^(-?)1$/, "$1") + "x"] : [];
  if (constant || terms.length === 0) terms.push(String(constant));
  return { question: { h, k, slope, constant }, answer: key(terms.join("+").replace("+-", "-")) };
}

export const linearRemainder: Shape<Limits, Question> = {
  id: "poly.remainder-linear",
  version: 1,
  answerKind: "simplified-expression",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: q => Math.abs(q.slope) + Math.abs(q.constant) + Math.abs(q.h) + Math.abs(q.k),
    width: q => prompt(q).length,
  }),
  answer,
  solveAgain,
  face: q => expressionFace(prompt(q)),
  steps(q) {
    const y1 = valueAt(q, q.h), y2 = valueAt(q, q.k);
    return [
      `((${y2}) - (${y1})) ÷ ((${q.k}) - (${q.h})) = ${q.slope}`,
      `(${y1}) - (${q.slope}) × (${q.h}) = ${q.constant}`,
      answer(q).parts[0].value,
    ].map(text => ({ text, marks: [] }));
  },
};
