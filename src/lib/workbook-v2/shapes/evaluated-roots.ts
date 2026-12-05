import type { Answer, AnswerKind, Notation } from "../contract";
import { notationText } from "../notation";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface RootForm {
  id: string;
  kind: AnswerKind;
  sizes: Range;
  prompt(size: number): Notation | string;
  value(size: number): string;
  work(size: number): string[];
  solve(text: string): { size: number; value: string } | null;
}

const number = (value: number | string): Notation => ({ kind: "num", text: String(value) });
const radical = (radicand: Notation): Notation => ({ kind: "root", radicand, index: null });

function evaluatedRoot(form: RootForm): Shape<{ size: Range }, number> {
  const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: form.kind, value }] });
  const answer = (size: number) => key(form.value(size));
  const list = ({ size }: { size: Range }) => Array.from({ length: size.max - size.min + 1 }, (_, i) => size.min + i);
  return {
    id: form.id, version: 1, answerKind: form.kind,
    readLimits: raw => readLimitsThat<{ size: Range }>(readLimitFields(raw, { size: form.sizes }, {}), limits => list(limits).length),
    ...smallSpace({
      list,
      item: question => ({ question, answer: answer(question) }),
      width(size) {
        const prompt = form.prompt(size);
        return (typeof prompt === "string" ? prompt.length : notationText(prompt).length) + form.value(size).length;
      },
      difficulty: size => size,
    }),
    answer,
    face: size => expressionFace(form.prompt(size)),
    steps: size => [...form.work(size), form.value(size)].map(text => ({ text, marks: [] })),
    solveAgain(rows) {
      const text = expressionOf(rows);
      if (text === null) return null;
      const solved = form.solve(text);
      if (!solved || !Number.isInteger(solved.size) || solved.size < form.sizes.min || solved.size > form.sizes.max) return null;
      return { question: solved.size, answer: key(solved.value) };
    },
  };
}

export const decimalRoot = evaluatedRoot({
  id: "root.decimal",
  kind: "decimal",
  sizes: { min: 1, max: 19 },
  prompt: size => radical(number((size ** 2 / 100).toFixed(2))),
  value: size => String(size / 10),
  work: size => [`${size / 10} × ${size / 10} = ${(size ** 2 / 100).toFixed(2)}`, `${size} ÷ 10 = ${size / 10}`],
  solve(text) {
    const matched = /^√\((\d)\.(\d{2})\)$/.exec(text);
    if (!matched) return null;
    const hundredths = Number(matched[1]) * 100 + Number(matched[2]);
    const tenths = Math.sqrt(hundredths);
    return { size: tenths, value: String(tenths / 10) };
  },
});

export const fractionRoot = evaluatedRoot({
  id: "root.fraction",
  kind: "fraction",
  sizes: { min: 1, max: 15 },
  prompt: size => radical({ kind: "frac", form: "stacked", num: number(size ** 2), den: number((size + 1) ** 2) }),
  value: size => `${size}/${size + 1}`,
  work: size => [
    `${size} × ${size} = ${size ** 2}`,
    `${size + 1} × ${size + 1} = ${(size + 1) ** 2}`,
    `${size} ÷ ${size + 1} = ${size}/${size + 1}`,
  ],
  solve(text) {
    const matched = /^√\(([1-9]\d{0,2})⁄([1-9]\d{0,2})\)$/.exec(text);
    if (!matched) return null;
    const numerator = Math.sqrt(Number(matched[1]));
    const denominator = Math.sqrt(Number(matched[2]));
    return denominator === numerator + 1 ? { size: numerator, value: `${numerator}/${denominator}` } : null;
  },
});

export const negativeSquareRoot = evaluatedRoot({
  id: "root.negative-square",
  kind: "whole-number",
  sizes: { min: 1, max: 15 },
  prompt: size => radical({
    kind: "power", exponent: number(2),
    base: { kind: "group", body: { kind: "row", items: [{ kind: "sign", sign: "−" }, number(size)] } },
  }),
  value: String,
  work: size => [
    `(-${size}) × (-${size}) = ${size ** 2}`,
    `${size ** 2} ÷ ${size} = ${size}`,
  ],
  solve(text) {
    const matched = /^√\(\(− ([1-9]\d?)\)\^2\)$/.exec(text);
    if (!matched) return null;
    const signed = -Number(matched[1]);
    const principalRoot = Math.sqrt(signed * signed);
    return { size: -signed, value: String(principalRoot) };
  },
});

export const scaledRoot = evaluatedRoot({
  id: "root.scaled",
  kind: "simplest-radical",
  sizes: { min: 1, max: 18 },
  prompt: size => ({ kind: "row", items: [number(size), radical(number(75))] }),
  value: size => `${5 * size}sqrt(3)`,
  work: size => ["5 × 5 × 3 = 75", `${size} × 5 = ${size * 5}`],
  solve(text) {
    const matched = /^([1-9]\d?) √\(75\)$/.exec(text);
    if (!matched) return null;
    const size = Number(matched[1]);
    const squared = size * size * 75;
    return { size, value: `${Math.sqrt(squared / 3)}sqrt(3)` };
  },
});

export const rootBounds = evaluatedRoot({
  id: "root.bounds",
  kind: "solution-pair",
  sizes: { min: 1, max: 15 },
  prompt: size => `Integer bounds of √${size ** 2 + size} (a, b)`,
  value: size => `(${size}, ${size + 1})`,
  work: size => [
    `${size} × ${size} = ${size ** 2}`,
    `${size + 1} × ${size + 1} = ${(size + 1) ** 2}`,
  ],
  solve(text) {
    const matched = /^Integer bounds of √([1-9]\d{0,2}) \(a, b\)$/.exec(text);
    if (!matched) return null;
    const radicand = Number(matched[1]);
    const lower = Math.floor(Math.sqrt(radicand));
    return lower * (lower + 1) === radicand ? { size: lower, value: `(${lower}, ${lower + 1})` } : null;
  },
});

export const squareAndRoots = evaluatedRoot({
  id: "root.square-and-roots",
  kind: "square-and-roots",
  sizes: { min: 1, max: 20 },
  prompt: size => `Square ${size} and give both roots`,
  value: size => `${size ** 2}, ±${size}`,
  work: size => [`${size} × ${size} = ${size ** 2}`, `(-${size}) × (-${size}) = ${size ** 2}`],
  solve(text) {
    const matched = /^Square ([1-9]\d?) and give both roots$/.exec(text);
    if (!matched) return null;
    const size = Number(matched[1]);
    const squared = size * size;
    return { size, value: `${squared}, ±${Math.sqrt(squared)}` };
  },
});
