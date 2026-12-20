import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { roots: Range }
interface Question { sum: number; product: number }
const bounds = { min: -12, max: 12 };
const signedTerm = (n: number, suffix: string) => {
  const magnitude = Math.abs(n);
  return `${n < 0 ? "-" : "+"}${suffix && magnitude === 1 ? "" : magnitude}${suffix}`;
};
const prompt = (q: Question) => `x^2${signedTerm(-q.sum, "x")}${signedTerm(q.product,"")}=0, x`;
function list({ roots }: Limits): Question[] {
  const questions: Question[] = [];
  for (let a = roots.min; a <= roots.max; a++) {
    for (let b = a; b <= roots.max; b++) questions.push({ sum: a+b, product: a*b });
  }
  return questions;
}
function solutions({ sum, product }: Question) {
  const gap = Math.sqrt(sum*sum - 4*product);
  return gap === 0 ? [sum/2] : [(sum-gap)/2, (sum+gap)/2];
}
const key = (values: number[]): Answer => ({ parts: [{ name: "answer", kind: "quadratic-solutions", value: values.join(", ") }] });
const answer = (q: Question) => key(solutions(q));
export const quadratic: Shape<Limits, Question> = {
  id: "eq.quadratic", version: 3, answerKind: "quadratic-solutions",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { roots: bounds }, {}), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: answer(question) }),
    difficulty: q => Math.abs(q.sum)+Math.abs(q.product), width: q => prompt(q).length }),
  answer, face: q => expressionFace(prompt(q)),
  steps(q) {
    const values = solutions(q);
    return [...values.map(x => `(${x}) × (${x}) - (${q.sum}) × (${x}) + (${q.product}) = 0`), values.join(", ")].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    const match = /^x\^2([+-]\d{0,2})x([+-]\d{1,3})=0, x$/.exec(text ?? "");
    if (!match) return null;
    const question = { sum: -Number(match[1].length === 1 ? match[1] + "1" : match[1]), product: Number(match[2]) };
    if (prompt(question) !== text?.replace(/([+-])1x/, "$1x")) return null;
    const values: number[] = [];
    for (let x = bounds.min; x <= bounds.max; x++) if (x*x-question.sum*x+question.product === 0) values.push(x);
    if (values.length !== 2 && !(values.length === 1 && 2*values[0] === question.sum)) return null;
    return { question, answer: key(values) };
  },
};
