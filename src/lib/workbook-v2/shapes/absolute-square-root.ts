import type { AnswerKind } from "../contract";
import { notationText, type Notation } from "../notation";
import { expressionFace, simplestText, stackedFraction } from "./fraction";
import { valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Question =
  | { form: "correct" | "integer"; size: number }
  | { form: "fraction" | "difference"; size: number; first: number };
const forms = ["integer", "fraction", "difference"] as const;
type EvaluationForm = (typeof forms)[number];
// Size is the integer magnitude, the fraction denominator, or the larger term of the difference.
interface Limits { size: Range; form?: EvaluationForm | "any" }

const sizeBounds = { min: 2, max: 30 };
const number = (value: number): Notation => ({ kind: "num", text: String(value) });

function base(q: Question): Notation {
  const minus: Notation = { kind: "sign", sign: "−" };
  if (q.form === "difference") return { kind: "row", items: [number(q.first), minus, number(q.size)] };
  const magnitude = q.form === "fraction" ? stackedFraction(q.first, q.size) : number(q.size);
  return { kind: "row", items: [minus, magnitude] };
}

function prompt(q: Question): Notation {
  const root: Notation = {
    kind: "root", index: null,
    radicand: { kind: "power", base: { kind: "group", body: base(q) }, exponent: number(2) },
  };
  return q.form === "correct"
    ? { kind: "row", items: [root, { kind: "sign", sign: "=" }, base(q)] }
    : root;
}

const separator = (q: Question) => q.form === "correct" ? ":" : "=";
const printed = (q: Question) => notationText(prompt(q)) + separator(q) + "□";

// All bases are negative. Their principal square root after squaring is their opposite.
function magnitude(q: Question) {
  if (q.form === "fraction") return { top: q.first, bottom: q.size };
  return { top: q.form === "difference" ? q.size - q.first : q.size, bottom: 1 };
}


const questions: Question[] = [];
for (let size = 2; size <= 30; size++) {
  questions.push({ form: "integer", size });
  if (size <= 15) questions.push({ form: "correct", size });
  for (let first = 1; first < size; first++) {
    if (size <= 9) questions.push({ form: "fraction", size, first });
    if (size <= 20) questions.push({ form: "difference", size, first });
  }
}
const byRow = new Map(questions.map(q => [printed(q), q]));
function shapeOf(id: string, kind: AnswerKind, correction: boolean): Shape<Limits, Question> {
  const inForm = questions.filter(question => (question.form === "correct") === correction);
  const list = ({ form, size }: Limits) => inForm.filter(question =>
    within(question.size, size) && (form === undefined || form === "any" || form === question.form));
  const answerOf = (value: string) => ({ parts: [{ name: "answer", kind, value }] });
  const answer = (question: Question) => answerOf(simplestText(magnitude(question)));
  const bounds = { size: correction ? { min: 2, max: 15 } : sizeBounds };
  const choices: Record<string, readonly string[]> = correction ? {} : { form: [...forms, "any"] };
  return {
    id,
    version: 1,
    answerKind: kind,
    readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, choices), limits => list(limits).length),
    ...smallSpace({
      list,
      item: question => ({ question: { ...question }, answer: answer(question) }),
      difficulty: q => q.size + (q.form === "fraction" || q.form === "difference" ? 30 : 0),
      width: q => 100 * answer(q).parts[0].value.length + notationText(prompt(q)).length,
    }),
    face(q) {
      if (!correction) return expressionFace(prompt(q));
      return { kind: "equation", tokens: [{ notation: prompt(q) }, { text: ":" }, { blank: "answer" }] };
    },
    answer,
    steps(q) {
      const { top, bottom } = magnitude(q);
      const negative = bottom === 1 ? `-${top}` : `-${top}/${bottom}`;
      const result = simplestText({ top, bottom });
      const work = q.form === "difference" ? [`${q.first} - ${q.size} = ${negative}`] : [];
      return [
        ...work,
        `(${negative}) × (${negative}) = ${result} × ${result}`,
        `0 - (${negative}) = ${result}`,
        result,
      ].map(text => ({ text, marks: [] }));
    },
    solveAgain(rows) {
      const question = rows.length === 1 ? byRow.get(rows[0]) : undefined;
      if (!question || (question.form === "correct") !== correction) return null;
      const expression = /^√\(\((.+?)\)\^2\)/.exec(rows[0])?.[1];
      if (!expression) return null;
      const faceValue = valueOf(expression);
      if (!faceValue || faceValue.top >= BigInt(0)) return null;
      const value = simplestText({ top: Number(-faceValue.top), bottom: Number(faceValue.bottom) });
      return { question, answer: answerOf(value) };
    },
  };
}

export const absoluteSquareRoot = shapeOf("root.absolute-square", "fraction", false);
export const correctNegativeSquareRoot = shapeOf("root.correct-negative-square", "whole-number", true);
