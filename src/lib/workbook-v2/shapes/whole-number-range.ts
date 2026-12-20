import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["open", "include-first", "include-last", "empty"] as const;
type Mode = typeof modes[number];
type Limits = { mode: Mode | "any"; start: Range };
type Question = { mode: Mode; start: number };

const starts = { min: -1, max: 5 };
const key = (values: readonly number[]): Answer => ({
  parts: [{ kind: "whole-number-set", name: "answer", value: values.length ? values.join(", ") : "none" }],
});

function bounds({ start, mode }: Question) {
  if (mode === "empty") return { lower: start, upper: start, lowerIncluded: true, upperIncluded: false };
  return { lower: start, upper: start + 4, lowerIncluded: mode === "include-first", upperIncluded: mode === "include-last" };
}

function prompt(q: Question) {
  const { lower, upper, lowerIncluded, upperIncluded } = bounds(q);
  const above = `x>${lowerIncluded ? "=" : ""}${lower}`;
  const below = `x<${upperIncluded ? "=" : ""}${upper}`;
  return q.mode === "empty" ? `${below} and ${above}` : `${above} and ${below}`;
}

function answer(q: Question) {
  const { lower, upper, lowerIncluded, upperIncluded } = bounds(q);
  const first = Math.max(0, lower + Number(!lowerIncluded));
  const last = upper - Number(!upperIncluded);
  return key(Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i));
}

function list({ mode, start }: Limits): Question[] {
  return modes.filter(form => mode === "any" || form === mode).flatMap(form =>
    Array.from({ length: start.max - start.min + 1 }, (_, i) => ({ mode: form, start: start.min + i })).filter(q => q.mode !== "include-first" || q.start >= 0));
}

export const wholeNumberRange: Shape<Limits, Question> = {
  id: "inequality.whole-number-range",
  version: 1,
  answerKind: "whole-number-set",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { start: starts }, { mode: [...modes, "any"] }), limits => list(limits).length),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }),
    form: q => q.mode,
    width: q => 20 * answer(q).parts[0].value.length + prompt(q).length,
    difficulty: q => q.mode === "empty" ? 2 : 1,
  }),
  face: q => expressionFace(prompt(q)),
  answer,
  steps: q => [
    { text: "Check each whole number against both bounds.", marks: [] },
    { text: answer(q).parts[0].value, marks: [] },
  ],
  solveAgain(rows) {
    const text = expressionOf(rows)?.replaceAll("≤", "<=").replaceAll("≥", ">=");
    if (!text) return null;
    const normal = /^x>(=?)(-?\d+) and x<(=?)(-?\d+)$/.exec(text);
    const empty = /^x<(-?\d+) and x>=(-?\d+)$/.exec(text);
    if (!normal && !empty) return null;
    const lower = Number(normal?.[2] ?? empty?.[2]);
    const upper = Number(normal?.[4] ?? empty?.[1]);
    const lowerIncluded = Boolean(empty || normal?.[1]);
    const upperIncluded = Boolean(normal?.[3]);
    if (lower < starts.min || lower > starts.max || upper !== (empty ? lower : lower + 4) ||
        lowerIncluded && upperIncluded || /\b0\d|-0\b/.test(text)) return null;
    const mode = empty ? "empty" : lowerIncluded ? "include-first" : upperIncluded ? "include-last" : "open";
    const candidates = Array.from({ length: Math.max(0, upper + 1) }, (_, n) => n);
    const values = candidates.filter(n => (n > lower || lowerIncluded && n === lower) && (n < upper || upperIncluded && n === upper));
    if (mode === "include-first" && lower < 0) return null;
    return { question: { mode, start: lower }, answer: key(values) };
  },
};
