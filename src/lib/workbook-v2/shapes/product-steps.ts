import { notationText } from "../notation";
import type { Answer, Notation } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readRadicalExpression } from "./read-radical-expression";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["outside", "unlike", "outside-alternate", "unlike-alternate"] as const;
type Mode = typeof modes[number];
type Limits = { mode: Mode | "any"; scale: Range };
type Question = { mode: Mode; scale: number };
const bounds = { min: 2, max: 8 };
const number = (n: number): Notation => ({ kind: "num", text: String(n) });
const root = (n: number): Notation => ({ kind: "root", index: null, radicand: number(n) });
const outside = (mode: Mode) => mode.startsWith("outside");
const bases = (mode: Mode) => mode.endsWith("-alternate") ? [5, 2] as const : [2, 3] as const;
const factor = (mode: Mode) => mode.endsWith("-alternate") ? 3 : 2;
function prompt({ mode, scale }: Question): Notation {
  const [a, b] = bases(mode);
  const first = root(a * scale ** 2);
  return { kind: "row", items: outside(mode) ? [number(factor(mode)), first] :
    [first, { kind: "sign", sign: "×" }, root(b * (scale + 1) ** 2)] };
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "finished-root", value }] });
function answer({ mode, scale }: Question) {
  const [a, b] = bases(mode);
  return key(outside(mode) ? `${factor(mode) * scale}sqrt(${a})` : `${scale * (scale + 1)}sqrt(${a * b})`);
}
const list = ({ mode, scale }: Limits): Question[] => modes.filter(form => mode === "any" || mode === form)
  .flatMap(form => Array.from({ length: scale.max - scale.min + 1 }, (_, i) => ({ mode: form, scale: scale.min + i })));

export const productSteps: Shape<Limits, Question> = {
  id: "root.product-steps", version: 1, answerKind: "finished-root",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { scale: bounds }, { mode: [...modes, "any"] }), rawLimits => list(rawLimits).length),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }), form: q => q.mode,
    width: q => 100 * answer(q).parts[0].value.length + notationText(prompt(q)).length,
    difficulty: q => (q.mode === "outside" ? 0 : 10) + q.scale,
  }),
  face: q => expressionFace(prompt(q)),
  answer,
  steps(q) {
    return [
      { text: outside(q.mode) ? `${factor(q.mode)} × ${q.scale}sqrt(${bases(q.mode)[0]})` : `${q.scale}sqrt(${bases(q.mode)[0]}) × ${q.scale + 1}sqrt(${bases(q.mode)[1]})`, marks: [] },
      { text: answer(q).parts[0].value, marks: [] },
    ];
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    if (!printed) return null;
    const question = list({ mode: "any", scale: bounds }).find(q => notationText(prompt(q)) === printed);
    if (!question) return null;
    const value = readRadicalExpression(printed.replaceAll("√", "sqrt").replace(/^(\d+) sqrt/, "$1×sqrt"));
    return value ? { question, answer: key(value) } : null;
  },
};
