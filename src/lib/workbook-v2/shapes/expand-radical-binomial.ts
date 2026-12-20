import { validRadical } from "../advanced-answers";
import type { Answer, Notation } from "../contract";
import { notationText } from "../notation";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readRadicalExpression, readRadicalSum } from "./read-radical-expression";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { radicand: Range; addend: Range }
interface Question { radicand: number; left: number; right: number }

const bounds = { radicand: { min: 2, max: 15 }, addend: { min: 1, max: 15 } };
const squareFreeRoots = [2, 3, 5, 6, 7, 10, 11, 13, 14, 15];
const answerWidth = 11;
const term = (coefficient: number, radicand: number) => `${coefficient === 1 ? "" : coefficient}sqrt(${radicand})`;
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "finished-root", value }] });
const valueOf = ({ radicand, left, right }: Question) => `${radicand + left * right}+${term(left + right, radicand)}`;
const answer = (question: Question) => key(valueOf(question));

function list({ radicand, addend }: Limits): Question[] {
  const questions: Question[] = [];
  for (const root of squareFreeRoots) {
    if (root < radicand.min || root > radicand.max) continue;
    for (let left = addend.min; left < addend.max; left++) {
      for (let right = left + 1; right <= addend.max; right++) {
        const question = { radicand: root, left, right };
        if (valueOf(question).length <= answerWidth) questions.push(question);
      }
    }
  }
  return questions;
}

const number = (n: number): Notation => ({ kind: "num", text: String(n) });
function notation({ radicand, left, right }: Question): Notation {
  const root: Notation = { kind: "root", index: null, radicand: number(radicand) };
  const bracket = (constant: number): Notation => ({
    kind: "group",
    body: { kind: "row", items: [root, { kind: "sign", sign: "+" }, number(constant)] },
  });
  return { kind: "row", items: [bracket(left), bracket(right)] };
}

export const expandRadicalBinomial: Shape<Limits, Question> = {
  id: "root.expand-binomial",
  version: 1,
  answerKind: "finished-root",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ radicand, left, right }) => radicand + left * right,
    width: question => 100 * valueOf(question).length + notationText(notation(question)).length,
  }),
  face: question => expressionFace(notation(question)),
  answer,
  steps(question) {
    const { radicand, left, right } = question;
    return [
      `${radicand} + ${term(right, radicand)} + ${term(left, radicand)} + ${left * right}`,
      valueOf(question),
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    const found = text && /^\(√\(([1-9]\d?)\) \+ ([1-9]\d?)\) \(√\(\1\) \+ ([1-9]\d?)\)$/.exec(text);
    if (!found) return null;
    const [, root, first, second] = found;
    const radicand = Number(root), left = Number(first), right = Number(second);
    if (radicand < 2 || radicand > 15 || left >= right || right > 15 || !validRadical(`sqrt(${root})`)) return null;
    const square = readRadicalExpression(`sqrt(${root})×sqrt(${root})`);
    if (square === null) return null;
    const value = `${Number(square) + left * right}+${left + right}sqrt(${root})`;
    return value.length > answerWidth ? null : { question: { radicand, left, right }, answer: key(value) };
  },
};

type CollectQuestion = Question & { adjustment: "add" | "subtract" };
const adjustments = ["add", "subtract"] as const;
const adjusted = (q: CollectQuestion) => q.left + q.right + (q.adjustment === "add" ? 1 : -1);
const collectedValue = (q: CollectQuestion) => `${q.radicand + q.left * q.right}+${term(adjusted(q), q.radicand)}`;
const collectAnswer = (q: CollectQuestion) => key(collectedValue(q));

function collectPrompts(limits: Limits): CollectQuestion[] {
  return list(limits).flatMap(q => adjustments.map(adjustment => ({ ...q, adjustment })))
    .filter(q => collectedValue(q).length <= answerWidth);
}

function collectNotation(q: CollectQuestion): Notation {
  const sign = q.adjustment === "add" ? "+" : "−";
  return { kind: "row", items: [
    notation(q), { kind: "sign", sign }, { kind: "root", index: null, radicand: number(q.radicand) },
  ] };
}

export const collectRadicalExpansion: Shape<Limits, CollectQuestion> = {
  id: "root.expand-collect",
  version: 1,
  answerKind: "finished-root",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => collectPrompts(limits).length),
  ...smallSpace({
    list: collectPrompts,
    item: question => ({ question, answer: collectAnswer(question) }),
    form: q => q.adjustment,
    difficulty: q => q.radicand + q.left * q.right,
    width: q => 100 * collectedValue(q).length + notationText(collectNotation(q)).length,
  }),
  face: q => expressionFace(collectNotation(q)),
  answer: collectAnswer,
  steps(q) {
    const { radicand, left, right, adjustment } = q;
    const sign = adjustment === "add" ? "+" : "-";
    const expanded = `${radicand} + ${term(right, radicand)} + ${term(left, radicand)} + ${left * right} ${sign} sqrt(${radicand})`;
    return [expanded, collectedValue(q)].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    const read = printed && /^(.+) ([+−]) √\(([1-9]\d?)\)$/.exec(printed);
    if (!read) return null;
    const [, product, sign, extra] = read;
    const expanded = expandRadicalBinomial.solveAgain([`${product}=□`]);
    if (!expanded || expanded.question.radicand !== Number(extra)) return null;
    const question: CollectQuestion = { ...expanded.question, adjustment: sign === "+" ? "add" : "subtract" };
    const sum = readRadicalSum(`(${expanded.answer.parts[0].value.replace(/(\d)(?=sqrt)/g, "$1×")})${sign === "+" ? "+" : "-"}sqrt(${extra})`);
    return sum && sum.value.length <= answerWidth ? { question, answer: key(sum.value) } : null;
  },
};
