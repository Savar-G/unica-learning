import type { Answer } from "../contract";
import { expressionOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { coefficient: Range; solution: Range }
interface Question { coefficient: number; right: number }
const COEFFICIENT = { min: 2, max: 9 };
const SOLUTION = { min: -9, max: 9 };
const prompt = (q: Question) => `${q.coefficient}x + 1 = ${q.right}, x`;
const solution = ({ coefficient, right }: Question) => (right - 1) / coefficient;
const key = (x: number): Answer => ({ parts: [{ name: "x", kind: "signed-number", value: String(x) }] });
function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (let c = limits.coefficient.min; c <= limits.coefficient.max; c++) {
    for (let x = limits.solution.min; x <= limits.solution.max; x++) questions.push({ coefficient: c, right: c * x + 1 });
  }
  return questions;
}
export const linearEquation: Shape<Limits, Question> = {
  id: "eq.linear", version: 1, answerKind: "signed-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { coefficient: COEFFICIENT, solution: SOLUTION }, {}), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: key(solution(question)) }),
    difficulty: q => Number(solution(q) < 0) * 1000 + Math.abs(solution(q)) * 10 + q.coefficient,
    width: q => prompt(q).length }),
  answer: q => key(solution(q)),
  face: q => ({ kind: "equation", tokens: [{ text: prompt(q) }, { text: "=" }, { blank: "x" }] }),
  steps(q) {
    const product = q.right - 1, x = solution(q);
    return [`(${q.right}) - 1 = ${product}`, `(${product}) ÷ ${q.coefficient} = ${x}`, String(x)].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const m = /^([2-9])x \+ 1 = (0|-?[1-9]\d?), x$/.exec(expressionOf(rows) ?? "");
    if (!m) return null;
    const question = { coefficient: Number(m[1]), right: Number(m[2]) };
    for (let x = SOLUTION.min; x <= SOLUTION.max; x++) {
      const left = valueOf(`${m[1]} × (${x}) + 1`);
      if (left?.top === BigInt(question.right) && left.bottom === BigInt(1)) return { question, answer: key(x) };
    }
    return null;
  },
};
