import { notationText } from "../notation";
import type { Answer, Notation } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readRadicalExpression } from "./read-radical-expression";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["outside", "unlike"] as const;
type Mode = typeof modes[number];
type Limits = { mode: Mode | "any"; scale: Range };
type Question = { mode: Mode; scale: number };
const bounds = { min: 2, max: 8 };
const number = (n: number): Notation => ({ kind: "num", text: String(n) });
const root = (n: number): Notation => ({ kind: "root", index: null, radicand: number(n) });
function prompt({ mode, scale }: Question): Notation {
  const first = root(2 * scale ** 2);
  return { kind: "row", items: mode === "outside" ? [number(2), first] :
    [first, { kind: "sign", sign: "×" }, root(3 * (scale + 1) ** 2)] };
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "finished-root", value }] });
const answer = ({ mode, scale }: Question) => key(mode === "outside" ? `${2 * scale}sqrt(2)` : `${scale * (scale + 1)}sqrt(6)`);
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
      { text: q.mode === "outside" ? `2 × ${q.scale}sqrt(2)` : `${q.scale}sqrt(2) × ${q.scale + 1}sqrt(3)`, marks: [] },
      { text: answer(q).parts[0].value, marks: [] },
    ];
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    if (!printed) return null;
    const outside = /^2 √\(([1-9]\d*)\)$/.exec(printed);
    const unlike = /^√\(([1-9]\d*)\) × √\(([1-9]\d*)\)$/.exec(printed);
    const radicand = Number((outside ?? unlike)?.[1]);
    const scale = Math.sqrt(radicand / 2);
    if (!Number.isInteger(scale) || scale < bounds.min || scale > bounds.max) return null;
    if (!outside && Number(unlike?.[2]) !== 3 * (scale + 1) ** 2) return null;
    const value = readRadicalExpression(outside ? `2×sqrt(${radicand})` : printed.replaceAll("√", "sqrt"));
    return value ? { question: { mode: outside ? "outside" : "unlike", scale }, answer: key(value) } : null;
  },
};
