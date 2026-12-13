// Check a quotient and remainder by multiplying, then adding the remainder.
import { divMentalBracket } from "./div-mental-bracket";
import { partsOf, readRemainder, type RemainderLimit } from "./division";
import { isExactly, readLimitFields, readLimitsThat, wholeFields, wholeNumber, type Range, type Shape } from "./shape";

interface Limits { dividend: Range; divisor: Range; remainder: RemainderLimit }
interface Question { dividend: number; divisor: number }

const bounds = { dividend: { min: 12, max: 999 }, divisor: { min: 2, max: 9 } };
const answer = ({ dividend }: Question) => wholeNumber(dividend);
const item = ({ dividend, divisor }: Question) => ({ question: { dividend, divisor }, answer: answer({ dividend, divisor }) });
const quotient = ({ dividend, divisor }: Question) => Math.floor(dividend / divisor);
const remainder = ({ dividend, divisor }: Question) => dividend % divisor;

export const divCheck: Shape<Limits, Question> = {
  id: "div.check",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}, {}, { remainder: readRemainder }), divMentalBracket.count),
  count: divMentalBracket.count,
  space(limits) {
    const pool = divMentalBracket.space!(limits);
    return { count: pool.count, seedIndependent: pool.seedIndependent, at: (index, seed) => item(pool.at(index, seed).question) };
  },
  generate: (limits, seed) => item(divMentalBracket.generate(limits, seed).question),
  contains(given, limits) {
    const numbers = wholeFields(given, ["dividend", "divisor"]);
    return numbers !== null && isExactly(given, numbers) &&
      divMentalBracket.contains!({ ...numbers, form: "bracket", parts: partsOf(limits.remainder) }, limits);
  },
  difficulty: ({ dividend }) => dividend,
  difficultyRange: divMentalBracket.difficultyRange,
  worstCase: (limits) => item(divMentalBracket.worstCase(limits).question),
  answer,
  solveAgain(rows) {
    if (rows.length !== 1) return null;
    const found = /^([1-9]\d{0,2}) *× *([2-9]) *\+ *([0-8]) *=□$/.exec(rows[0]);
    if (!found) return null;
    const [q, divisor, left] = found.slice(1).map(Number);
    const dividend = q * divisor + left;
    return left < divisor && dividend >= 12 && dividend <= 999
      ? { question: { dividend, divisor }, answer: wholeNumber(dividend) }
      : null;
  },
  face: (q) => ({
    kind: "equation",
    // Both divisor and remainder are one digit. The addition fits the second number cell on an existing facts page.
    tokens: [{ text: String(quotient(q)) }, { text: "×" }, { text: `${q.divisor}+${remainder(q)}` },
      { text: "=" }, { blank: "answer" }],
  }),
  steps(q) {
    const times = quotient(q), left = remainder(q);
    return [`${times} × ${q.divisor} = ${q.dividend - left}`, `${q.dividend - left} + ${left} = ${q.dividend}`, String(q.dividend)]
      .map(text => ({ text, marks: [] }));
  },
};
