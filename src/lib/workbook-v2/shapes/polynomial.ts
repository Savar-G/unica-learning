import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readQuadratic } from "./quadratic-expression";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Operation = "collect" | "monomials" | "polynomials" | "factor" | "factor-letter";
interface Limits { first: Range; second: Range; operation: Operation | "any" }
interface Question { a: number; b: number; operation: Operation }
const bounds = { min: 2, max: 4 };
const operations = ["collect", "monomials", "polynomials", "factor", "factor-letter"] as const;
function list({ first, second, operation }: Limits): Question[] {
  const questions: Question[] = [];
  for (let a = first.min; a <= first.max; a++) {
    for (let b = second.min; b <= second.max; b++) {
      for (const op of operations) if (operation === "any" || op === operation) questions.push({ a, b, operation: op });
    }
  }
  return questions;
}
function expression({ a, b, operation }: Question): string {
  if (operation === "collect") return `${a}x + ${b}x`;
  if (operation === "monomials") return `${a}x × ${b}x`;
  if (operation === "factor-letter") return `Factor ${a}x^2 + ${a * b}x`;
  if (operation === "factor") return `Factor ${a}x + ${a * b}`;
  return `(x + ${a})(x + ${b})`;
}
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
function answer({ a, b, operation }: Question) {
  if (operation === "collect") return key(`${a + b}x`);
  if (operation === "monomials") return key(`${a * b}x^2`);
  if (operation === "factor-letter") return key(`${a}x(x+${b})`);
  if (operation === "factor") return key(`${a}(x+${b})`);
  return key(`x^2+${a + b}x+${a * b}`);
}
export const polynomial: Shape<Limits, Question> = {
  id: "alg.polynomial", version: 1, answerKind: "simplified-expression",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { first: bounds, second: bounds }, { operation: [...operations, "any"] }), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: answer(question) }),
    difficulty: q => operations.indexOf(q.operation) * 100 + q.a + q.b,
    width: q => Math.max(expression(q).length, answer(q).parts[0].value.length) }),
  answer, face: q => expressionFace(expression(q)),
  steps(q) {
    const value = answer(q).parts[0].value;
    return [`${expression(q).replace(/^Factor /, "")} = ${value}`, value].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text) return null;
    const commonLetter = /^Factor ([2-4])x\^2 \+ ([1-9]\d?)x$/.exec(text);
    if (commonLetter) {
      const a = Number(commonLetter[1]), linear = Number(commonLetter[2]), b = linear / a;
      if (!Number.isInteger(b) || b < bounds.min || b > bounds.max) return null;
      // Cancel the common x and compare the remaining linear polynomials at two distinct inputs.
      if (![0, 1].every(x => a*x + linear === a*(x+b))) return null;
      return { question: { a, b, operation: "factor-letter" }, answer: key(`${a}x(x+${b})`) };
    }
    const factoring = /^Factor ([2-4])x \+ ([1-9]\d?)$/.exec(text);
    if (factoring) {
      const coefficients = readQuadratic(text.slice(7));
      if (!coefficients) return null;
      const [constant, a] = coefficients;
      const b = constant / a;
      if (!Number.isInteger(b) || b < bounds.min || b > bounds.max) return null;
      return { question: { a, b, operation: "factor" }, answer: key(`${a}(x+${b})`) };
    }
    const product = /^\(x \+ ([2-4])\)\(x \+ ([2-4])\)$/.exec(text);
    const terms = /^([2-4])x ([+×]) ([2-4])x$/.exec(text);
    if (!product && !terms) return null;
    const question: Question = product ? { operation: "polynomials", a: Number(product[1]), b: Number(product[2]) }
      : { operation: terms![2] === "+" ? "collect" : "monomials", a: Number(terms![1]), b: Number(terms![3]) };
    const coefficients = readQuadratic(text);
    if (!coefficients) return null;
    const [constant, linear, square] = coefficients;
    const value = [square === 1 ? "x^2" : square && `${square}x^2`, linear && `${linear}x`, constant].filter(Boolean).join("+");
    return { question, answer: key(value) };
  },
};
