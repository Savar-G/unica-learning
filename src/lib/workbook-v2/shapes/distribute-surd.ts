import type { Answer, Notation } from "../contract";
import { notationText } from "../notation";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readRadicalExpression } from "./read-radical-expression";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { radicand: Range }
interface Question { factor: number; other: number }

const bounds = { radicand: { min: 2, max: 14 } };
const nonsquares = [2, 3, 5, 6, 7, 8, 10, 11, 12, 13, 14];
const answerWidth = 11;
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "finished-root", value }] });

function productRoot(product: number): string {
  for (let coefficient = Math.floor(Math.sqrt(product)); coefficient >= 2; coefficient--) {
    const square = coefficient * coefficient;
    if (product % square === 0) return `${coefficient}sqrt(${product / square})`;
  }
  return `sqrt(${product})`;
}

const valueOf = ({ factor, other }: Question) => `${factor}+${productRoot(factor * other)}`;
const answer = (question: Question) => key(valueOf(question));

function list({ radicand }: Limits): Question[] {
  const roots = nonsquares.filter(root => root >= radicand.min && root <= radicand.max);
  const questions: Question[] = [];
  for (const [index, factor] of roots.entries()) {
    for (const other of roots.slice(index + 1)) {
      if (Number.isInteger(Math.sqrt(factor * other))) continue;
      const question = { factor, other };
      if (valueOf(question).length <= answerWidth) questions.push(question);
    }
  }
  return questions;
}

const root = (n: number): Notation => ({
  kind: "root", index: null, radicand: { kind: "num", text: String(n) },
});
function notation({ factor, other }: Question): Notation {
  const outside = root(factor);
  const sum: Notation = { kind: "row", items: [root(other), { kind: "sign", sign: "+" }, outside] };
  return { kind: "row", items: [outside, { kind: "group", body: sum }] };
}

export const distributeSurd: Shape<Limits, Question> = {
  id: "root.distribute-surd",
  version: 1,
  answerKind: "finished-root",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ factor, other }) => factor * other,
    width: question => 100 * valueOf(question).length + notationText(notation(question)).length,
  }),
  face: question => expressionFace(notation(question)),
  answer,
  steps(question) {
    const { factor, other } = question;
    return [`sqrt(${factor * other}) + ${factor}`, valueOf(question)].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    const found = text && /^√\(([1-9]\d?)\) \(√\(([1-9]\d?)\) \+ √\(\1\)\)$/.exec(text);
    if (!found) return null;
    const [, a, b] = found;
    const factor = Number(a), other = Number(b);
    if (factor < 2 || factor >= other || other > 14 || Number.isInteger(Math.sqrt(factor)) || Number.isInteger(Math.sqrt(other))) return null;
    const radical = readRadicalExpression(`sqrt(${a})×sqrt(${b})`);
    if (!radical?.includes("sqrt(")) return null;
    const value = `${a}+${radical}`;
    return value.length > answerWidth ? null : { question: { factor, other }, answer: key(value) };
  },
};
