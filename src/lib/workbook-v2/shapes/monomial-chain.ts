import type { Answer, Notation } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { monomialNotation } from "./monomial";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { n: Range }
interface Question { n: number }

const factors = { min: 2, max: 18 };
const simplified = (coefficient: number | bigint) => `${coefficient}x^4`;
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const answer = ({ n }: Question) => key(simplified(2 * n));
const term = (coefficient: number, exponent: number) => monomialNotation({ coefficient, powers: [["x", exponent]] });

function face({ n }: Question) {
  const product: Notation = { kind: "row", items: [term(n, 3), { kind: "sign", sign: "×" }, term(6, 2)] };
  return expressionFace({ kind: "row", items: [
    { kind: "group", body: product }, { kind: "sign", sign: "÷" }, term(3, 1),
  ] });
}

export const monomialChain: Shape<Limits, Question> = {
  id: "poly.monomial-chain",
  version: 1,
  answerKind: "simplified-expression",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { n: factors }, {}), ({ n }) => n.max - n.min + 1),
  ...smallSpace({
    list: ({ n }: Limits) => Array.from({ length: n.max - n.min + 1 }, (_, i) => ({ n: n.min + i })),
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ n }) => n,
    width: ({ n }) => String(n).length + simplified(2 * n).length,
  }),
  answer,
  face,
  steps({ n }) {
    const product = `${6 * n}x^5`;
    const result = simplified(2 * n);
    return [`${n}x^3 × 6x^2 = ${product}`, "3 + 2 - 1 = 4", `${product} ÷ (3x) = ${result}`, result]
      .map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text || text !== text.trim() || /\d\s+\d/.test(text)) return null;
    const match = /^\(([1-9]\d?)x\^3×6x\^2\)÷3x$/.exec(text.replace(/\s+/g, ""));
    if (!match) return null;
    const n = Number(match[1]);
    if (!within(n, factors)) return null;
    const coefficient = valueOf(`(${n} × 6) ÷ 3`);
    return coefficient?.bottom === BigInt(1) ? { question: { n }, answer: key(simplified(coefficient.top)) } : null;
  },
};
