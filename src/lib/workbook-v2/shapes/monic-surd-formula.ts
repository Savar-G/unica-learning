import type { Answer } from "../contract";
import { quadraticSurdAnswer, quadraticSurdKey } from "../quadratic-surd-answer";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { linear: Range; constant: Range }
interface Question { linear: number; constant: number }

const polynomial = ({ linear, constant }: Question) => `x^2-${linear === 1 ? "" : linear}x-${constant}`;
const discriminant = ({ linear, constant }: Question) => linear * linear + 4 * constant;
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "quadratic-solutions", value }] });
const answer = (q: Question) => key(quadraticSurdKey(q.linear, discriminant(q)));
const irrational = (square: number) => !Number.isInteger(Math.sqrt(square));

function list({ linear, constant }: Limits): Question[] {
  const result: Question[] = [];
  for (let b = linear.min; b <= linear.max; b++) {
    for (let c = constant.min; c <= constant.max; c++) {
      const question = { linear: b, constant: c };
      if (irrational(discriminant(question))) result.push(question);
    }
  }
  return result;
}

function monicSurdRoots(id: string, form: "equation" | "zeros"): Shape<Limits, Question> {
  const zeros = form === "zeros";
  const range = { min: 1, max: zeros ? 16 : 10 };
  const bounds = { linear: range, constant: range };
  const prompt = (q: Question) => zeros ? `Zeros of y=${polynomial(q)}` : `${polynomial(q)}=0, x`;
  const printed = zeros
    ? /^Zeros of y=x\^2-(1[0-6]|[2-9])?x-(1[0-6]|[1-9])$/
    : /^x\^2-(10|[2-9])?x-(10|[1-9])=0, x$/;

  return {
    id,
    version: 1,
    answerKind: "quadratic-solutions",
    readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
    ...smallSpace({
      list,
      item: question => ({ question, answer: answer(question) }),
      difficulty: discriminant,
      width: question => Math.max(prompt(question).length, answer(question).parts[0].value.length),
    }),
    face: question => expressionFace(prompt(question)),
    answer,
    steps(question) {
      const { linear, constant } = question;
      const square = discriminant(question);
      return [
        ...(zeros ? [`${polynomial(question)} = 0`] : []),
        `(-${linear}) × (-${linear}) - 4 × 1 × (-${constant}) = ${square}`,
        `x = (${linear}+/-sqrt(${square}))/2`,
        answer(question).parts[0].value,
      ].map(text => ({ text, marks: [] }));
    },
    solveAgain(rows) {
      const match = printed.exec(expressionOf(rows) ?? "");
      if (!match) return null;
      const linear = Number(match[1] ?? 1), constant = Number(match[2]);
      // Recover the squared offset from (x - linear/2)^2 after reading the paper.
      const squaredOffset = constant + (linear / 2) ** 2;
      const value = quadraticSurdAnswer(`(${linear}±√${4 * squaredOffset})/2`);
      return value ? { question: { linear, constant }, answer: key(value.value) } : null;
    },
  };
}

export const monicSurdFormula = monicSurdRoots("quadratic.formula-monic-surds", "equation");
export const parabolaZeros = monicSurdRoots("parabola.zeros", "zeros");
