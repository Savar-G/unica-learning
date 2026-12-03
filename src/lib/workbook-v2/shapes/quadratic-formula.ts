import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const forms = ["fractional-linear", "scaled", "difference", "fractional-leading"] as const;
type Form = (typeof forms)[number];
interface Limits {
  form: Form | "any";
  size: Range;
}
interface Question {
  form: Form;
  size: number;
}
interface Equation {
  a: number;
  b: number;
  c: number;
  prompt: string;
}
const signed = (n: number) => (n < 0 ? String(n) : "+" + n);
function equation({ form, size: n }: Question): Equation {
  switch (form) {
    case "fractional-linear":
      // (4x-n)(4x+n+2)=0 has roots -(n+2)/4 and n/4.
      return { a: 16, b: 8, c: -n * (n + 2), prompt: `x^2+x/2=${n * (n + 2)}/16, x` };
    case "scaled":
      return { a: 2, b: -2 * n, c: -4 * n * n, prompt: `2x^2${signed(-2 * n)}x${signed(-4 * n * n)}=0, x` };
    case "difference":
      return { a: 1, b: 0, c: -n * n, prompt: `x^2-${n * n}=0, x` };
    case "fractional-leading":
      return { a: 1, b: -1, c: -n * (n + 1), prompt: `x^2/2-x/2=${(n * (n + 1)) / 2}, x` };
  }
}
function fraction(n: number, d: number) {
  let a = Math.abs(n),
    b = d;
  while (b) [a, b] = [b, a % b];
  return a === d ? String(n / d) : `${n / a}/${d / a}`;
}
const key = (first: string, second: string): Answer => ({
  parts: [{ name: "answer", kind: "quadratic-solutions", value: `${first}, ${second}` }],
});
function answer(q: Question) {
  const { a, b, c } = equation(q);
  const root = Math.sqrt(b * b - 4 * a * c);
  return key(fraction(-b - root, 2 * a), fraction(-b + root, 2 * a));
}
function list({ form, size }: Limits): Question[] {
  return forms
    .filter((one) => form === "any" || form === one)
    .flatMap((one) =>
      Array.from({ length: size.max - size.min + 1 }, (_, i) => ({ form: one, size: size.min + i })),
    )
    .filter((q) => answer(q).parts[0].value.length <= 9);
}
const full: Limits = { form: "any", size: { min: 1, max: 7 } };
export const quadraticFormula: Shape<Limits, Question> = {
  id: "quadratic.formula",
  version: 1,
  answerKind: "quadratic-solutions",
  readLimits: (raw) =>
    readLimitsThat<Limits>(
      readLimitFields(raw, { size: full.size }, { form: [...forms, "any"] }),
      (limits) => list(limits).length,
    ),
  ...smallSpace({
    list,
    item: (question) => ({ question, answer: answer(question) }),
    difficulty: (q) => 20 * forms.indexOf(q.form) + q.size,
    width: (q) => Math.max(equation(q).prompt.length, answer(q).parts[0].value.length),
  }),
  answer,
  face: (q) => expressionFace(equation(q).prompt),
  steps(q) {
    const { a, b, c } = equation(q),
      disc = b * b - 4 * a * c,
      r = Math.sqrt(disc);
    return [
      `(${b}) × (${b}) - 4 × ${a} × (${c}) = ${disc}`,
      `${r} × ${r} = ${disc}`,
      `(${-b} - ${r}) ÷ ${2 * a} = ${fraction(-b - r, 2 * a)}`,
      `(${-b} + ${r}) ÷ ${2 * a} = ${fraction(-b + r, 2 * a)}`,
      answer(q).parts[0].value,
    ].map((text) => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows) ?? "";
    const fractional = /^x\^2\+x\/2=([1-9]\d{0,2})\/16, x$/.exec(text);
    const scaled = /^2x\^2(-[1-9]\d{0,2})x(-[1-9]\d{0,2})=0, x$/.exec(text);
    const difference = /^x\^2-([1-9]\d{0,2})=0, x$/.exec(text);
    const leading = /^x\^2\/2-x\/2=([1-9]\d{0,2}), x$/.exec(text);
    let a: number, b: number, c: number, question: Question;
    if (fractional) {
      a = 16;
      b = 8;
      c = -Number(fractional[1]);
      question = { form: "fractional-linear", size: Math.sqrt(1 - c) - 1 };
    } else if (scaled) {
      a = 2;
      b = Number(scaled[1]);
      c = Number(scaled[2]);
      if (c !== -(b * b)) return null;
      question = { form: "scaled", size: -b / 2 };
    } else if (difference) {
      a = 1;
      b = 0;
      c = -Number(difference[1]);
      question = { form: "difference", size: Math.sqrt(-c) };
    } else if (leading) {
      a = 1;
      b = -1;
      c = -2 * Number(leading[1]);
      question = { form: "fractional-leading", size: (Math.sqrt(1 - 4 * c) - 1) / 2 };
    } else return null;
    if (
      !Number.isInteger(question.size) ||
      question.size < full.size.min ||
      question.size > full.size.max
    )
      return null;
    // Substitute quarter-integers into the coefficients recovered from the printed equation.
    const roots = Array.from({ length: 113 }, (_, i) => i - 56).filter(
      (k) => a * k * k + 4 * b * k + 16 * c === 0,
    );
    if (roots.length !== 2) return null;
    const value = roots.map(k => {
      if (k % 4 === 0) return String(k / 4);
      return k % 2 === 0 ? `${k / 2}/2` : `${k}/4`;
    }).join(", ");
    return { question, answer: { parts: [{ name: "answer", kind: "quadratic-solutions", value }] } };
  },
};
