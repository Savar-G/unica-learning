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
const radical = (radicand: Notation): Notation => ({ kind: "root", radicand });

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
        return Math.max(typeof prompt === "string" ? prompt.length : notationText(prompt).length, form.value(size).length);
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
  work: size => [`${size / 10} × ${size / 10} = ${(size ** 2 / 100).toFixed(2)}`],
  solve(text) {
    const matched = /^√\((\d)\.(\d{2})\)$/.exec(text);
    if (!matched) return null;
    const hundredths = Number(matched[1]) * 100 + Number(matched[2]);
    const tenths = Math.sqrt(hundredths);
    return { size: tenths, value: String(tenths / 10) };
  },
});
