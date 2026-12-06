import type { Answer } from "../contract";
import { notationText, type Notation } from "../notation";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readRadicalExpression } from "./read-radical-expression";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Term { coefficient: number; radicand: number }
interface Question { first: Term; second: Term }

const forms = ["one-root", "two-roots"] as const;
type Form = (typeof forms)[number];
interface Limits { form: Form | "any"; firstCoefficient: Range; secondCoefficient: Range }

const coefficientBounds = { min: 1, max: 6 };
const bounds = { firstCoefficient: coefficientBounds, secondCoefficient: coefficientBounds };
const terms: Term[] = Array.from({ length: 6 }, (_, i) => ({ coefficient: i + 1, radicand: 1 }));
for (const radicand of [2, 3, 5, 6, 7]) {
  for (let coefficient = 1; coefficient <= 4; coefficient++) terms.push({ coefficient, radicand });
}

// The cross terms cancel, so only the two squared terms remain.
const square = ({ coefficient, radicand }: Term) => coefficient ** 2 * radicand;
const form = ({ first, second }: Question): Form =>
  first.radicand === 1 || second.radicand === 1 ? "one-root" : "two-roots";
const number = (value: number): Notation => ({ kind: "num", text: String(value) });
function term({ coefficient, radicand }: Term): Notation {
  if (radicand === 1) return number(coefficient);
  const root: Notation = { kind: "root", radicand: number(radicand), index: null };
  return coefficient === 1 ? root : { kind: "row", items: [number(coefficient), root] };
}

function notation({ first, second }: Question): Notation {
  const a = term(first), b = term(second);
  const group = (sign: "+" | "−"): Notation => ({
    kind: "group", body: { kind: "row", items: [a, { kind: "sign", sign }, b] },
  });
  const plus = group("+"), minus = group("−");
  return { kind: "row", items: square(first) % 2 === 0 ? [minus, plus] : [plus, minus] };
}

const questions = terms.flatMap(first => terms
  .filter(second => (first.radicand !== 1 || second.radicand !== 1) && square(first) !== square(second))
  .map(second => ({ first, second })));
const byText = new Map(questions.map(question => [notationText(notation(question)), question]));
const within = (value: number, { min, max }: Range) => min <= value && value <= max;
const list = (limits: Limits) => questions.filter(question =>
  (limits.form === "any" || form(question) === limits.form)
  && within(question.first.coefficient, limits.firstCoefficient)
  && within(question.second.coefficient, limits.secondCoefficient));
const answerOf = (value: string): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value }] });
const answer = ({ first, second }: Question) => answerOf(String(square(first) - square(second)));

export const radicalConjugates: Shape<Limits, Question> = {
  id: "rad.conjugate",
  version: 1,
  answerKind: "signed-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { form: [...forms, "any"] }), limits => list(limits).length),
  ...smallSpace({
    list,
    item: ({ first, second }) => ({ question: { first: { ...first }, second: { ...second } }, answer: answer({ first, second }) }),
    width: question => 10 * answer(question).parts[0].value.length + notationText(notation(question)).length / 10,
    difficulty: question => (form(question) === "two-roots" ? 10 : 0) + Math.max(question.first.coefficient, question.second.coefficient),
  }),
  face: question => expressionFace(notation(question)),
  answer,
  steps({ first, second }) {
    const a = square(first), b = square(second);
    const squaredWork = ({ coefficient, radicand }: Term) => {
      const product = `${coefficient} × ${coefficient}`;
      return radicand === 1 ? product : `${product} × ${radicand}`;
    };
    return [
      `${squaredWork(first)} - ${squaredWork(second)} = ${a} - ${b}`,
      `${a} - ${b} = ${a - b}`,
      String(a - b),
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    const question = text ? byText.get(text) : undefined;
    if (!text || !question) return null;
    const value = readRadicalExpression(text.replaceAll("−", "-").replaceAll("√", "sqrt").replaceAll(" ", "").replace(/(\d)(?=sqrt)/g, "$1×"));
    return value === null ? null : { question, answer: answerOf(value) };
  },
};
