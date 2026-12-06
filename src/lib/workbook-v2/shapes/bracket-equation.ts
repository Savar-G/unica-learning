import type { Answer } from "../contract";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { factor: Range; offset: Range }
interface Question { factor: number; offset: number; quotient: number }

const max = 14;
const factors = { min: 2, max };
const offsets = { min: 1, max: max - 1 };
const solution = ({ offset, quotient }: Question) => offset + quotient;
const rightSide = ({ factor, quotient }: Question) => factor * quotient;
const prompt = (q: Question) => `${q.factor}(x - ${q.offset}) = ${rightSide(q)}, x`;
const answer = (q: Question): Answer => ({ parts: [{ name: "x", kind: "signed-number", value: String(solution(q)) }] });

function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (let factor = limits.factor.min; factor <= limits.factor.max; factor++) {
    for (let offset = limits.offset.min; offset <= limits.offset.max; offset++) {
      const largestQuotient = Math.min(Math.floor(max / factor), max - offset);
      for (let quotient = 1; quotient <= largestQuotient; quotient++) questions.push({ factor, offset, quotient });
    }
  }
  return questions;
}

export const bracketEquation: Shape<Limits, Question> = {
  id: "eq.brackets", version: 1, answerKind: "signed-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { factor: factors, offset: offsets }, {}), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: q => q.factor + q.offset + q.quotient,
    width: q => prompt(q).length,
  }),
  face: q => ({ kind: "equation", tokens: [{ text: prompt(q) }, { text: "=" }, { blank: "x" }] }),
  answer,
  steps(q) {
    return [
      `${rightSide(q)} ÷ ${q.factor} = ${q.quotient}`,
      `${q.quotient} + ${q.offset} = ${solution(q)}`,
      String(solution(q)),
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^([1-9]\d?)\(x - ([1-9]\d?)\) = ([1-9]\d?), x$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const [factor, offset, right] = match.slice(1).map(Number);
    if (!within(factor, factors) || !within(offset, offsets) || right > max) return null;
    for (let x = offset + 1; x <= max; x++) {
      if (factor * (x - offset) !== right) continue;
      const question = { factor, offset, quotient: x - offset };
      return { question, answer: answer(question) };
    }
    return null;
  },
};
