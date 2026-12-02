import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["quadratic", "remainder", "limit", "derivative", "integral", "pythagoras", "logarithm", "vertex", "slope", "modulus", "exponential", "cubic-derivative"] as const;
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
    case "cubic-derivative": return `f(x)=${a}x^3, f'(${b})`;
    case "vertex": return `Minimum y: y=(x-${a})^2+${b}`;
    case "slope": return `Slope through (0,${b}) and (2,${b+2*a})`;
    case "modulus": return `f(x)=|x-${a}|, f(${b})`;
    case "exponential": return `f(x)=${a}^x, f(${b})`;
    case "pythagoras": return `Right legs ${a*a + 2*a*b}, ${2*b*(a+b)}. Hypotenuse`;
    case "logarithm": return `log base ${a} of ${a**b}`;
    case "quadratic": return `f(x)=${a}x^2+1, f(${b})`;
    case "remainder": return `Remainder: (${a}x^2+1)/(x-${b})`;
    case "limit": return `lim x->${b}: ${a}(x^2-${b*b})/(x-${b})`;
    case "derivative": return `f(x)=${a}x^2, f'(${b})`;
    case "integral": return `Integral of ${2*a}x from 0 to ${b}`;
  }
}
function arithmetic({ mode, a, b }: Question) {
  if (mode === "cubic-derivative") return { expression: `3 × ${a} × ${b} × ${b}`, value: 3*a*b*b };
  if (mode === "exponential") return { expression: Array(b).fill(String(a)).join(" × "), value: a**b };
  if (mode === "modulus") return { expression: `${Math.max(a,b)} - ${Math.min(a,b)}`, value: Math.abs(a-b) };
  if (mode === "slope") return { expression: `(${b+2*a} - ${b}) ÷ 2`, value: a };
  if (mode === "vertex") return { expression: `(${a} - ${a}) × (${a} - ${a}) + ${b}`, value: b };
  if (mode === "pythagoras") return { expression: `(${a+b} × ${a+b}) + (${b} × ${b})`, value: (a+b)**2+b*b };
  if (mode === "logarithm") return { expression: Array.from({length:b}, () => String(a)).join(" × "), value: b };
  if (mode === "quadratic" || mode === "remainder") return { expression: `${a} × ${b} × ${b} + 1`, value: a*b*b+1 };
  if (mode === "integral") return { expression: `${a} × ${b} × ${b} - 0`, value: a*b*b };
  return { expression: mode === "derivative" ? `2 × ${a} × ${b}` : `${a} × (${b} + ${b})`, value: 2*a*b };
}
const key = (v: number): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value: String(v) }] });
const answer = (q: Question) => key(arithmetic(q).value);
const readers: Record<Mode, RegExp> = {
  "cubic-derivative": /^f\(x\)=([2-9])x\^3, f'\(([2-9])\)$/,
  vertex: /^Minimum y: y=\(x-([2-9])\)\^2\+([2-9])$/,
  slope: /^Slope through \(0,([2-9])\) and \(2,([1-9]\d?)\)$/,
  modulus: /^f\(x\)=\|x-([2-9])\|, f\(([2-9])\)$/,
  exponential: /^f\(x\)=([2-9])\^x, f\(([2-9])\)$/,
  pythagoras: /^Right legs (\d+), (\d+)\. Hypotenuse$/,
  logarithm: /^log base ([2-9]) of ([1-9]\d{0,8})$/,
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
    if (mode === "cubic-derivative") {
      // For a cubic the central difference at unit spacing exceeds the slope by its leading coefficient.
      const f = (x: number) => first * x ** 3;
      return { question: { mode, a: first, b: second }, answer: key((f(second + 1) - f(second - 1)) / 2 - first) };
    }
    if (mode === "slope") {
      const slope = (second-first)/2;
      if (!Number.isInteger(slope) || slope < 2 || slope > 9) return null;
      return { question: {mode, a: slope, b: first}, answer: key(slope) };
    }
    if (mode === "vertex" || mode === "modulus" || mode === "exponential") {
      const question = {mode, a: first, b: second};
      if (mode === "vertex") {
        // The minimum of the monic quadratic is at -B/2. Evaluate its expanded form there.
        const linear = -2*first, constant = first*first+second, x = -linear/2;
        return { question, answer: key(x*x + linear*x + constant) };
      }
      if (mode === "modulus") return { question, answer: key(Math.sqrt((second-first)**2)) };
      let power = 1;
      for (let exponent = 0; exponent < second; exponent++) power *= first;
      return { question, answer: key(power) };
    }
    if (mode === "logarithm") {
      let power = second, exponent = 0;
      while (power > 1 && power % first === 0) { power /= first; exponent++; }
      if (power !== 1 || exponent < bounds.min || exponent > bounds.max) return null;
      return { question: { mode, a: first, b: exponent }, answer: key(exponent) };
    }
    if (mode === "pythagoras") {
      const hypotenuse = Math.sqrt(first**2 + second**2);
      if (!Number.isInteger(hypotenuse)) return null;
      const b = Math.sqrt((hypotenuse-first)/2), a = Math.sqrt((hypotenuse+first)/2)-b;
      if (![a,b].every(n => Number.isInteger(n) && n >= bounds.min && n <= bounds.max)) return null;
      return { question: { mode, a, b }, answer: key(hypotenuse) };
    }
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
  id: "function.value", version: 2, answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { coefficient: bounds, input: bounds }, { mode: [...modes, "any"] }), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: answer(question) }), difficulty: q => modes.indexOf(q.mode)*100 + q.a+q.b, width: q => prompt(q).length }),
  answer, face: q => expressionFace(prompt(q)), solveAgain: read,
  steps(q) {
    const { expression, value } = arithmetic(q);
    if (q.mode === "logarithm") {
      // Divide by the base repeatedly and count those divisions.
      return [`${expression} = ${q.a**q.b}`, `${Array.from({ length: q.b }, () => "1").join(" + ")} = ${value}`, String(value)].map(text => ({ text, marks: [] }));
    }
    return [`${expression} = ${value}`, String(value)].map(text => ({ text, marks: [] }));
  },
};
