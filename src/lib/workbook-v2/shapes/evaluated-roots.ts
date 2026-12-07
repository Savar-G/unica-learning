import type { Answer, AnswerKind } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { readRadicalExpression } from "./read-radical-expression";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { size: Range }
interface Form {
  id: string;
  kind: AnswerKind;
  bounds: Range;
  expression(n: number): string;
  value(n: number): string;
  work(n: number): string[];
  read(expression: string): { size: number; value: string } | null;
}

const fractionText = (n: number, d: number) => `${n}/${d}`;
const exactRoot = (value: string) => readRadicalExpression(`sqrt(${value})`);
const root = (value: number) => Math.sqrt(value);

function shapeOf(form: Form): Shape<Limits, number> {
  const { id, kind, bounds, expression, value } = form;
  const answerOf = (value: string): Answer => ({ parts: [{ name: "answer", kind, value }] });
  const answer = (n: number) => answerOf(value(n));
  const list = ({ size }: Limits) => Array.from({ length: size.max - size.min + 1 }, (_, i) => size.min + i);
  return {
    id,
    version: 1,
    answerKind: kind,
    readLimits: (raw) => readLimitsThat<Limits>(readLimitFields(raw, { size: bounds }, {}), (l) => list(l).length),
    ...smallSpace({
      list,
      item: (question) => ({ question, answer: answer(question) }),
      width: (n) => expression(n).length,
      difficulty: (n) => n,
    }),
    answer,
    face: (n) => expressionFace(expression(n)),
    steps: (n) => [...form.work(n), value(n)].map((text) => ({ text, marks: [] })),
    solveAgain(rows) {
      const text = expressionOf(rows);
      if (!text) return null;
      const read = form.read(text);
      if (!read || !Number.isInteger(read.size) || read.size < bounds.min || read.size > bounds.max) return null;
      return { question: read.size, answer: answerOf(read.value) };
    },
  };
}

export const fractionRoot = shapeOf({
  id: "root.fraction",
  kind: "fraction",
  bounds: { min: 1, max: 15 },
  expression: (n) => `sqrt(${n * n}/${(n + 1) ** 2})`,
  value: (n) => fractionText(n, n + 1),
  work: (n) => [
    `${n} × ${n} = ${n * n}`,
    `${n + 1} × ${n + 1} = ${(n + 1) ** 2}`,
    `${n} ÷ ${n + 1} = ${fractionText(n, n + 1)}`,
  ],
  read(text) {
    const match = /^sqrt\(([1-9]\d*)\/([1-9]\d*)\)$/.exec(text);
    if (!match) return null;
    const numerator = root(Number(match[1])), denominator = root(Number(match[2]));
    return Number.isInteger(numerator) && denominator === numerator + 1
      ? { size: numerator, value: fractionText(numerator, denominator) } : null;
  },
});

export const negativeSquareRoot = shapeOf({
  id: "root.negative-square",
  kind: "whole-number",
  bounds: { min: 1, max: 15 },
  expression: (n) => `sqrt((-${n})^2)`,
  value: String,
  work: (n) => [`(-${n}) × (-${n}) = ${n * n}`, `${n * n} ÷ ${n} = ${n}`],
  read(text) {
    const signed = Number(/^sqrt\(\((-[1-9]\d*)\)\^2\)$/.exec(text)?.[1]);
    const value = Number.isInteger(signed) ? exactRoot(String(signed * signed)) : null;
    return value === null ? null : { size: -signed, value };
  },
});

function decimal(n: number, places: number) {
  return (n / 10 ** places).toFixed(places);
}

export const decimalRoot = shapeOf({
  id: "root.decimal",
  kind: "decimal",
  bounds: { min: 2, max: 16 },
  expression: (n) => `sqrt(${decimal(n * n, 2)})`,
  value: (n) => String(n / 10),
  work: (n) => [
    `${n} × ${n} = ${n * n}`,
    `${n} ÷ 10 = ${n / 10}`,
  ],
  read(text) {
    const squared = /^sqrt\(((?:0|[1-9]\d*)\.\d{2})\)$/.exec(text)?.[1];
    if (!squared) return null;
    const exact = valueOf(squared);
    if (!exact) return null;
    const numerator = root(Number(exact.top * BigInt(100) / exact.bottom));
    return Number.isInteger(numerator) ? { size: numerator, value: String(numerator / 10) } : null;
  },
});
