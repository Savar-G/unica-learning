import { expressionFace, gcd, lcm } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, wholeNumber, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const FORMS = ["nested", "shared-factor", "coprime-third", "any"] as const;
type Form = (typeof FORMS)[number];
type Question = { a: number; b: number; c: number };
interface Limits {
  numbers: Range;
  multiple: Range;
  form: Form;
}

const bounds = { numbers: { min: 2, max: 36 }, multiple: { min: 4, max: 999 } };
const multiple = ({ a, b, c }: Question) => lcm(lcm(a, b), c);
const answer = (q: Question) => wholeNumber(multiple(q));
const prompt = ({ a, b, c }: Question) => `LCM(${a},${b},${c})`;

function formOf({ a, b, c }: Question): Exclude<Form, "any"> | null {
  if (b % a === 0 && c % b === 0) return "nested";
  if (c % a === 0 && c % b === 0) return null;
  const ab = gcd(a, b), ac = gcd(a, c), bc = gcd(b, c);
  if (gcd(ab, c) > 1) return "shared-factor";
  if ([ab, ac, bc].filter(common => common > 1).length === 1) return "coprime-third";
  return null;
}

function list({ numbers, multiple: target, form }: Limits): Question[] {
  const questions: Question[] = [];
  for (let a = numbers.min; a < numbers.max; a++) {
    for (let b = a + 1; b < numbers.max; b++) {
      for (let c = b + 1; c <= numbers.max; c++) {
        const q = { a, b, c };
        const actual = formOf(q);
        if (actual && (form === "any" || actual === form) && within(multiple(q), target)) questions.push(q);
      }
    }
  }
  return questions;
}

function solveAgain(rows: readonly string[]) {
  const printed = /^LCM\(([1-9]\d?),([1-9]\d?),([1-9]\d?)\)$/.exec(expressionOf(rows) ?? "");
  if (!printed) return null;
  const [a, b, c] = printed.slice(1).map(Number);
  const q = { a, b, c };
  if (a >= b || b >= c || !within(a, bounds.numbers) || !within(c, bounds.numbers) || !formOf(q)) return null;
  // The largest input must divide the answer. Check its multiples in ascending order.
  for (let n = c; n <= bounds.multiple.max; n += c) {
    if (n % a === 0 && n % b === 0) return { question: q, answer: wholeNumber(n) };
  }
  return null;
}

export const lcmThree: Shape<Limits, Question> = {
  id: "lcm.three",
  version: 1,
  answerKind: "whole-number",
  readLimits: (raw) => readLimitsThat<Limits>(readLimitFields(raw, bounds, { form: FORMS }), limits => list(limits).length),
  ...smallSpace({
    list,
    item: (question) => ({ question, answer: answer(question) }),
    difficulty(q) {
      const form = formOf(q);
      return (form === "nested" ? 0 : form === "shared-factor" ? 1_000 : 2_000) + multiple(q);
    },
    width: q => prompt(q).length * 10 + String(multiple(q)).length,
  }),
  answer,
  solveAgain,
  face: q => expressionFace(prompt(q)),
  steps({ a, b, c }) {
    const first = lcm(a, b);
    const result = lcm(first, c);
    return [`${a} ÷ ${gcd(a, b)} × ${b} = ${first}`, `${first} ÷ ${gcd(first, c)} × ${c} = ${result}`, String(result)].map(text => ({ text, marks: [] }));
  },
};
