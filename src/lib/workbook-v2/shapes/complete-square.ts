import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const forms = ["square", "shifted", "even", "odd"] as const;
type Form = (typeof forms)[number];
interface Limits {
  form: Form | "any";
  radius: Range;
}
interface Question {
  form: Form;
  twiceShift: number;
  twiceRadius: number;
}

function list({ form, radius }: Limits): Question[] {
  const questions: Question[] = [];
  for (const style of forms) {
    if (form !== "any" && form !== style) continue;
    const shifts = style === "square" ? [0] : style === "odd" ? [-5, -3, 1, 3, 5] : [-6, -4, -2, 2, 4, 6];
    for (const shift of shifts) {
      for (let r = radius.min; r <= radius.max; r++) {
        questions.push({ form: style, twiceShift: shift, twiceRadius: 2 * r - (style === "odd" ? 1 : 0) });
      }
    }
  }
  return questions;
}
function signed(n: number) {
  return n > 0 ? "+" + n : String(n);
}
function prompt(q: Question) {
  const { twiceShift: h, twiceRadius: r } = q;
  if (q.form === "square") return `x^2=${(r / 2) ** 2}, x`;
  if (q.form === "shifted") return `(x${signed(h / 2)})^2=${(r / 2) ** 2}, x`;
  const linear = h === 1 ? "+x" : h === -1 ? "-x" : signed(h) + "x";
  return `x^2${linear}=${(r * r - h * h) / 4}, x`;
}
function key(low: number, high: number): Answer {
  return { parts: [{ name: "answer", kind: "quadratic-solutions", value: `${low}, ${high}` }] };
}
function answer({ twiceShift: h, twiceRadius: r }: Question) {
  return key((-h - r) / 2, (-h + r) / 2);
}

export const completeSquare: Shape<Limits, Question> = {
  id: "quadratic.complete-square",
  version: 2,
  answerKind: "quadratic-solutions",
  readLimits: (raw) =>
    readLimitsThat<Limits>(
      readLimitFields(raw, { radius: { min: 1, max: 8 } }, { form: [...forms, "any"] }),
      (limits) => list(limits).length,
    ),
  ...smallSpace({
    list,
    item: (question) => ({ question, answer: answer(question) }),
    difficulty: (q) => q.twiceRadius + Math.abs(q.twiceShift) + 20 * forms.indexOf(q.form),
    width: (q) => Math.max(prompt(q).length, answer(q).parts[0].value.length),
  }),
  answer,
  face: (q) => expressionFace(prompt(q)),
  steps(q) {
    const { twiceShift: h, twiceRadius: r } = q;
    const steps =
      q.form === "even" || q.form === "odd"
        ? [`${(r * r - h * h) / 4} + (${h}/2) × (${h}/2) = ${r * r}/4`]
        : [];
    return [
      ...steps,
      `(-${r} - (${h})) ÷ 2 = ${(-r - h) / 2}`,
      `(${r} - (${h})) ÷ 2 = ${(r - h) / 2}`,
      answer(q).parts[0].value,
    ].map((text) => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text) return null;
    const match = /^(?:x\^2(?:([+-]\d*)x)?|\(x([+-]\d+)\)\^2)=(-?\d+), x$/.exec(text);
    if (!match) return null;
    const rhs = Number(match[3]),
      h = match[2] ? 2 * Number(match[2]) : Number(match[1]?.length === 1 ? match[1] + "1" : match[1] ?? 0);
    const form = match[2] ? "shifted" : !match[1] ? "square" : h % 2 ? "odd" : "even";
    const f = (x: number) => (match[2] ? (x + h / 2) ** 2 : x * x + h * x);
    const roots = Array.from({ length: 23 }, (_, i) => i - 11).filter((x) => f(x) === rhs);
    if (roots.length !== 2) return null;
    const question: Question = { form, twiceShift: h, twiceRadius: roots[1] - roots[0] };
    if (
      !list({ form, radius: { min: 1, max: 8 } }).some(
        (q) => q.twiceShift === h && q.twiceRadius === question.twiceRadius,
      ) ||
      prompt(question) !== text.replace(/([+-])1x/, "$1x")
    )
      return null;
    return { question, answer: key(roots[0], roots[1]) };
  },
};
