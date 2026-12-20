import { answerLine, notationToken, tokenText, type Answer, type FieldsFace } from "../contract";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Limits = { radicand: Range };
type Question = { radicand: number };
const bounds = { min: 4, max: 120 };
const label = "Value or bounds";

function face({ radicand }: Question): FieldsFace {
  const equation = notationToken({ kind: "row", items: [
    { kind: "var", name: "x" }, { kind: "sign", sign: "=" },
    { kind: "root", index: null, radicand: { kind: "num", text: String(radicand) } },
  ] });
  return { kind: "fields", prompt: tokenText(equation), mathPrompt: [equation], rows: [{ label, blank: "answer" }] };
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "exact-range", value }] });

function answer({ radicand }: Question): Answer {
  const root = Math.sqrt(radicand), lower = Math.floor(root);
  return key(Number.isInteger(root) ? `x=${lower}` : `${lower}<x<${lower + 1}`);
}

export const rootBounds: Shape<Limits, Question> = {
  id: "root.bounds",
  version: 1,
  answerKind: "exact-range",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { radicand: bounds }, {}), limits => limits.radicand.max - limits.radicand.min + 1),
  ...smallSpace({
    list: ({ radicand }) => Array.from({ length: radicand.max - radicand.min + 1 }, (_, i) => ({ radicand: radicand.min + i })),
    item: question => ({ question, answer: answer(question) }),
    form: q => Number.isInteger(Math.sqrt(q.radicand)) ? "whole" : "bounds",
    width: q => 100 * answer(q).parts[0].value.length + face(q).prompt.length,
    difficulty: q => q.radicand,
  }),
  face,
  answer,
  steps(question) {
    const radicand = question.radicand;
    const lower = Math.floor(Math.sqrt(radicand)), upper = lower + 1;
    const squares = lower ** 2 === radicand ? `${lower} × ${lower} = ${radicand}` :
      `${lower ** 2} < ${radicand} < ${upper ** 2}`;
    return [squares, answerLine(answer(question))].map(text => ({ text, marks: [] }));
  },
  solveAgain([prompt, row, ...rest]) {
    if (row !== label + "□" || rest.length) return null;
    const radicand = Number(/^x = √\(([1-9]\d*)\)$/.exec(prompt)?.[1]);
    if (!Number.isInteger(radicand) || radicand < bounds.min || radicand > bounds.max) return null;
    const upper = Array.from({ length: 11 }, (_, i) => i + 1).find(n => n * n >= radicand);
    if (upper === undefined) return null;
    const result = upper * upper === radicand ? `x=${upper}` : `${upper - 1}<x<${upper}`;
    return { question: { radicand }, answer: key(result) };
  },
};
