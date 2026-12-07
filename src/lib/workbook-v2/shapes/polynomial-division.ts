import type { Answer, Notation } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { monomialNotation } from "./monomial";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { n: Range }
interface Question { n: number }

const scales = { min: 2, max: 18 };
const result = "3x^2-2x+1";
const answer = (): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value: result }] });
const term = (coefficient: number, exponent: number) => monomialNotation({ coefficient, powers: [["x", exponent]] });

function face({ n }: Question) {
  const numerator: Notation = { kind: "row", items: [
    term(6 * n, 3), { kind: "sign", sign: "−" }, term(4 * n, 2), { kind: "sign", sign: "+" }, term(2 * n, 1),
  ] };
  return expressionFace({ kind: "row", items: [
    { kind: "group", body: numerator }, { kind: "sign", sign: "÷" }, term(2 * n, 1),
  ] });
}

export const polynomialDivision: Shape<Limits, Question> = {
  id: "poly.divide",
  version: 1,
  answerKind: "simplified-expression",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { n: scales }, {}), ({ n }) => n.max - n.min + 1),
  ...smallSpace({
    list: ({ n }: Limits) => Array.from({ length: n.max - n.min + 1 }, (_, i) => ({ n: n.min + i })),
    item: question => ({ question, answer: answer() }),
    difficulty: ({ n }) => n,
    width: ({ n }) => [6 * n, 4 * n, 2 * n].reduce((total, coefficient) => total + String(coefficient).length, String(2 * n).length),
  }),
  answer,
  face,
  steps({ n }) {
    const divisor = `${2 * n}x`;
    return [`${6 * n}x^3 ÷ (${divisor}) = 3x^2`, `-${4 * n}x^2 ÷ (${divisor}) = -2x`, `${divisor} ÷ (${divisor}) = 1`, result]
      .map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text || text !== text.trim() || /\d\s+\d/.test(text)) return null;
    const printed = /^\(([1-9]\d{0,2})x\^3-([1-9]\d?)x\^2\+([1-9]\d?)x\)÷([1-9]\d?)x$/
      .exec(text.replaceAll("−", "-").replace(/\s+/g, ""));
    if (!printed) return null;
    const [a, b, c, divisor] = printed.slice(1).map(Number);
    const n = divisor / 2;
    if (!Number.isInteger(n) || !within(n, scales)) return null;
    const dividePrinted = (coefficient: number) => {
      const quotient = valueOf(`${coefficient} ÷ ${divisor}`);
      return quotient?.bottom === BigInt(1) ? quotient.top : null;
    };
    const quadratic = dividePrinted(a);
    const linear = dividePrinted(-b);
    const constant = dividePrinted(c);
    if (quadratic !== BigInt(3) || linear !== BigInt(-2) || constant !== BigInt(1)) return null;
    const value = `${quadratic}x^2${linear}x+${constant}`;
    return { question: { n }, answer: { parts: [{ name: "answer", kind: "simplified-expression", value }] } };
  },
};
