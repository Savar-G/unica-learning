import { expressionFace, gcd, lcm } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, readRange, wholeNumber, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const FORMS = ["any", "nested", "shared-factor"] as const;
type Form = (typeof FORMS)[number];
interface Question { a: number; b: number }
interface Limits { numbers: Range; form: Form; multiple?: Range; pairs?: [number, number][] }

const bounds = { numbers: { min: 2, max: 20 } };
const answer = ({ a, b }: Question) => wholeNumber(lcm(a, b));
const prompt = ({ a, b }: Question) => `LCM(${a},${b})`;

function allows({ a, b }: Question, form: Form) {
  if (form === "nested") return b % a === 0;
  return form === "any" || gcd(a, b) > 1;
}

function list({ numbers, form, multiple, pairs }: Limits): Question[] {
  const questions: Question[] = [];
  const allowed = pairs && new Set(pairs.map(pair => pair.join(",")));
  for (let a = numbers.min; a < numbers.max; a++) {
    for (let b = a + 1; b <= numbers.max; b++) {
      const question = { a, b };
      if (allows(question, form) && (!multiple || within(lcm(a, b), multiple)) && (!allowed || allowed.has(`${a},${b}`))) questions.push(question);
    }
  }
  return questions;
}

function solveAgain(rows: readonly string[]) {
  const printed = /^LCM\(([1-9]\d?), *([1-9]\d?)\)$/.exec(expressionOf(rows) ?? "");
  if (!printed) return null;
  const a = Number(printed[1]), b = Number(printed[2]);
  if (a >= b || !within(a, bounds.numbers) || !within(b, bounds.numbers)) return null;
  for (let candidate = b; candidate <= a * b; candidate += b) {
    if (candidate % a === 0) return { question: { a, b }, answer: wholeNumber(candidate) };
  }
  return null;
}

export const lcmPair: Shape<Limits, Question> = {
  id: "lcm.pair",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { form: FORMS }, {}, {
    pairs(fields, name) {
      if (!Object.hasOwn(fields, name)) return { value: undefined };
      const raw = fields[name];
      const valid = (pair: unknown): pair is [number, number] => Array.isArray(pair) && pair.length === 2
        && pair.every(n => Number.isInteger(n) && within(n, bounds.numbers)) && pair[0] < pair[1];
      if (!Array.isArray(raw) || !raw.length || !raw.every(valid) || new Set(raw.map(pair => pair.join(","))).size !== raw.length) {
        return { problem: "pairs must be distinct ascending pairs of inputs from 2 to 20" };
      }
      return { value: raw.map(pair => [...pair]) };
    },
    multiple(fields, name) {
      if (!Object.hasOwn(fields, name)) return { value: undefined };
      const range = readRange(fields, name, { min: 2, max: 380 });
      return typeof range === "string" ? { problem: range } : { value: range };
    },
  }), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ a, b }) => a / gcd(a, b) * 100 + b,
    width: question => prompt(question).length * 10 + answer(question).parts[0].value.length,
  }),
  answer,
  solveAgain,
  face: question => expressionFace(prompt(question)),
  steps({ a, b }) {
    const result = lcm(a, b);
    const lines = [];
    for (let value = b, k = 1; value <= result; value += b, k++) lines.push(`${b} × ${k} = ${value}`);
    return [...lines, String(result)].map(text => ({ text, marks: [] }));
  },
};
