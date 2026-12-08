import type { Answer } from "../contract";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits {
  /** Leading coefficient when the dividend is written in powers of px. */
  leading: Range;
  divisorScale: Range;
  divisorConstant: Range;
  remainder: Range;
}

interface Question {
  a: number;
  b: number;
  c: number;
  d: number;
  p: number;
  q: number;
}

const bounds = {
  leading: { min: 1, max: 9 },
  divisorScale: { min: 1, max: 5 },
  divisorConstant: { min: -6, max: 6 },
  remainder: { min: -3000, max: 3000 },
};

const signed = (n: number) => n < 0 ? String(n) : `+${n}`;
const xTerm = (n: number) => n === 1 ? "x" : n === -1 ? "-x" : `${n}x`;
const prompt = ({ a, b, c, d, p, q }: Question) => {
  const cubic = xTerm(a * p ** 3) + "^3";
  const square = `${signed(b * p ** 2)}x^2`;
  const linear = (c > 0 ? "+" : "") + xTerm(c * p);
  return `(${cubic}${square}${linear}${signed(d)})/(${xTerm(p)}${signed(q)})`;
};

// The printed polynomial is in powers of px. At the zero of the divisor, px = -q.
const evaluate = ({ a, b, c, d, q }: Question) => ((a * -q + b) * -q + c) * -q + d;
const key = (value: number): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value: String(value) }] });
const answer = (question: Question) => key(evaluate(question));

function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (let p = limits.divisorScale.min; p <= limits.divisorScale.max; p++) {
    for (let q = limits.divisorConstant.min; q <= limits.divisorConstant.max; q++) {
      if (q === 0 || (p > 1 && q % p === 0)) continue;
      for (let a = limits.leading.min; a <= limits.leading.max; a++) {
        for (const b of [-2, 2]) for (const c of [-1, 1]) for (const d of [-3, 3]) {
          const question = { a, b, c, d, p, q };
          if (within(evaluate(question), limits.remainder)) questions.push(question);
        }
      }
    }
  }
  return questions;
}

function solveAgain(rows: readonly string[]) {
  if (rows.length !== 1) return null;
  const match = /^\(([1-9]\d{0,3})?x\^3([+-][1-9]\d?)x\^2([+-](?:[2-5])?)x([+-]3)\)\/\(([2-5])?x([+-][1-6])\)R□$/.exec(rows[0]);
  if (!match || match[0] !== rows[0]) return null;
  const [, cubic, square, linear, constant, scale, offset] = match;
  const [A, B, C, D, p, q] = [Number(cubic ?? 1), Number(square), Number(linear.length === 1 ? linear + "1" : linear), Number(constant), Number(scale ?? 1), Number(offset)];
  const a = A / p ** 3, b = B / p ** 2, c = C / p, d = D;
  if (!Number.isInteger(a) || !within(a, bounds.leading) || cubic === "1" ||
      Math.abs(b) !== 2 || Math.abs(c) !== 1 || (p > 1 && q % p === 0)) return null;

  // Substitute -q/p into the expanded printed polynomial, using a common denominator.
  const numerator = -A * q ** 3 + B * q ** 2 * p - C * q * p ** 2 + D * p ** 3;
  return { question: { a, b, c, d, p, q }, answer: key(numerator / p ** 3) };
}

export const polynomialRemainder: Shape<Limits, Question> = {
  id: "poly.remainder",
  version: 1,
  answerKind: "signed-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ a, p, q }) => 10 * p + a + Math.abs(q),
    width: q => prompt(q).length,
  }),
  answer,
  solveAgain,
  face: question => ({ kind: "equation", tokens: [{ text: prompt(question) }, { text: "R" }, { blank: "answer" }] }),
  steps({ a, b, c, d, p, q }) {
    const root = p === 1 ? String(-q) : `${-q}/${p}`;
    const x = `(${root})`;
    const value = evaluate({ a, b, c, d, p, q });
    return [
      `${p} × ${x} + (${q}) = 0`,
      `${a * p ** 3} × ${x} × ${x} × ${x} + (${b * p ** 2}) × ${x} × ${x} + (${c * p}) × ${x} + (${d}) = ${value}`,
      String(value),
    ].map(text => ({ text, marks: [] }));
  },
};
