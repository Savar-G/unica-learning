import { pick } from "../hash";
import { expressionFace } from "./fraction";
import { isExactly, readLimitFields, readLimitsThat, wholeFields, wholeNumber, within, type Range, type Shape } from "./shape";
import { solveProductRows } from "./whole-arithmetic";

const bounds = { tens: { min: 20, max: 90 }, other: { min: 10, max: 999 } };
interface Limits { tens: Range; other: Range }
interface Question { tens: number; other: number }

const answer = ({ tens, other }: Question) => wholeNumber(tens * other);
const item = (question: Question) => ({ question, answer: answer(question) });
const difficulty = ({ tens, other }: Question) => other * 10 + tens / 10;

function space({ tens, other }: Limits) {
  const first = Math.ceil(tens.min / 10);
  const last = Math.floor(tens.max / 10);
  const decades = Math.max(0, last - first + 1);
  const count = decades * (other.max - other.min + 1);
  const widest = { tens: last * 10, other: other.max };
  return {
    count, widest,
    easiest: difficulty({ tens: first * 10, other: other.min }),
    hardest: difficulty(widest),
    at: (index: number) => item({ tens: (first + index % decades) * 10, other: other.min + Math.floor(index / decades) }),
  };
}

export const mulLineTensFirst: Shape<Limits, Question> = {
  id: "mul.line-tens-first",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => space(limits).count),
  count: limits => space(limits).count,
  space,
  generate(limits, seed) {
    const pool = space(limits);
    return pool.at(pick(seed, pool.count));
  },
  answer,
  contains(question, limits) {
    const operands = wholeFields(question, ["tens", "other"]);
    return operands !== null && isExactly(question, operands) &&
      operands.tens % 10 === 0 && within(operands.tens, limits.tens) && within(operands.other, limits.other);
  },
  difficulty,
  difficultyRange(limits) {
    const { easiest, hardest } = space(limits);
    return { easiest, hardest };
  },
  worstCase: limits => item(space(limits).widest),
  solveAgain(rows) {
    const found = rows.length === 1 && /^([2-9])0 *× *([1-9]\d{1,2}) *=□$/.exec(rows[0]);
    if (!found) return null;
    const unitProduct = solveProductRows([found[2], `×${found[1]}`]);
    if (!unitProduct) return null;
    return {
      question: { tens: 10 * Number(found[1]), other: Number(found[2]) },
      answer: wholeNumber(10 * Number(unitProduct.answer.parts[0].value)),
    };
  },
  steps({ tens, other }) {
    const digit = tens / 10;
    const partial = digit * other;
    const product = String(tens * other);
    return [
      `${tens} × ${other} = ${digit} × ${other} × 10`,
      `${digit} × ${other} × 10 = ${partial} × 10`,
      `${partial} × 10 = ${product}`,
      product,
    ].map(text => ({ text, marks: [] }));
  },
  face: ({ tens, other }) => expressionFace(`${tens} × ${other}`),
};
