import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["quadratic", "remainder", "limit", "derivative", "integral"] as const;
type Mode = (typeof modes)[number];
interface Limits { mode: Mode | "any"; coefficient: Range; input: Range }
interface Question { mode: Mode; a: number; b: number }
const bounds = { min: 2, max: 9 };
function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (const mode of modes.filter(m => limits.mode === "any" || m === limits.mode)) {
    for (let a = limits.coefficient.min; a <= limits.coefficient.max; a++) {
      for (let b = limits.input.min; b <= limits.input.max; b++) questions.push({ mode, a, b });
    }
  }
  return questions;
}
function prompt({ mode, a, b }: Question) {
  switch (mode) {
    case "quadratic": return `f(x)=${a}x^2+1, f(${b})`;
    case "remainder": return `Remainder: (${a}x^2+1)/(x-${b})`;
    case "limit": return `lim x->${b}: ${a}(x^2-${b*b})/(x-${b})`;
    case "derivative": return `f(x)=${a}x^2, f'(${b})`;
    case "integral": return `Integral of ${2*a}x from 0 to ${b}`;
  }
}
function arithmetic({ mode, a, b }: Question) {
  if (mode === "quadratic" || mode === "remainder") return { expression: `${a} × ${b} × ${b} + 1`, value: a*b*b+1 };
  if (mode === "integral") return { expression: `${a} × ${b} × ${b} - 0`, value: a*b*b };
  return { expression: mode === "derivative" ? `2 × ${a} × ${b}` : `${a} × (${b} + ${b})`, value: 2*a*b };
}
const key = (v: number): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value: String(v) }] });
const answer = (q: Question) => key(arithmetic(q).value);
const readers: Record<Mode, RegExp> = {
  quadratic: /^f\(x\)=([2-9])x\^2\+1, f\(([2-9])\)$/,
  remainder: /^Remainder: \(([2-9])x\^2\+1\)\/\(x-([2-9])\)$/,
  derivative: /^f\(x\)=([2-9])x\^2, f'\(([2-9])\)$/,
  integral: /^Integral of (4|6|8|10|12|14|16|18)x from 0 to ([2-9])$/,
  limit: /^lim x->([2-9]): ([2-9])\(x\^2-(\d+)\)\/\(x-([2-9])\)$/,
};
function read(rows: readonly string[]) {
  const text = expressionOf(rows) ?? "";
  for (const mode of modes) {
    const found = readers[mode].exec(text);
    if (!found) continue;
    const [first, second, square, last] = found.slice(1).map(Number);
    const a = mode === "integral" ? first / 2 : mode === "limit" ? second : first;
    const b = mode === "limit" ? first : second;
    if (mode === "limit" && (last !== b || square !== b*b)) return null;
    // The symmetric difference quotient is exact for a quadratic. For a linear
    // integrand the trapezoid area is exact over the whole interval.
    let expression = `${a} × ${b} × ${b} + 1`;
    if (mode === "derivative") expression = `(${a} × ${b+1} × ${b+1} - ${a} × ${b-1} × ${b-1}) ÷ 2`;
    if (mode === "integral") expression = `(0 + ${first} × ${b}) × ${b} ÷ 2`;
    if (mode === "limit") expression = `${a} × (2 × ${b})`;
    const exact = valueOf(expression);
    if (!exact || exact.bottom !== BigInt(1)) return null;
    return { question: { mode, a, b }, answer: key(Number(exact.top)) };
  }
  return null;
}
export const functionValues: Shape<Limits, Question> = {
  id: "function.value", version: 1, answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { coefficient: bounds, input: bounds }, { mode: [...modes, "any"] }), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: answer(question) }), difficulty: q => modes.indexOf(q.mode)*100 + q.a+q.b, width: q => prompt(q).length }),
  answer, face: q => expressionFace(prompt(q)), solveAgain: read,
  steps(q) {
    const { expression, value } = arithmetic(q);
    return [`${expression} = ${value}`, String(value)].map(text => ({ text, marks: [] }));
  },
};
