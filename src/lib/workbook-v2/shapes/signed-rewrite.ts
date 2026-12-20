import type { Answer } from "../contract";
import { expressionFace, simplestText } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const wholeForms = ["position", "keep-positive", "opposite-positive", "opposite-negative"] as const;
type WholeForm = (typeof wholeForms)[number] | "position-right";
const forms = [...wholeForms, "opposite-fraction", "any", "position-both", "position-right"] as const;
interface Limits { mode: (typeof forms)[number]; magnitude: Range; denominator: Range }
type Question =
  | { mode: WholeForm; magnitude: number }
  | { mode: "opposite-fraction"; magnitude: number; denominator: number };

const bounds = { magnitude: { min: 1, max: 16 }, denominator: { min: 2, max: 16 } };
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "fraction", value }] });
const wholePrompt = {
  position: (n: number) => `${n} to the left of 0`,
  "position-right": (n: number) => `${n} to the right of 0`,
  "keep-positive": (n: number) => `+(+${n})`,
  "opposite-positive": (n: number) => `-(+${n})`,
  "opposite-negative": (n: number) => `-(-${n})`,
};
function prompt(q: Question): string {
  return q.mode === "opposite-fraction"
    ? `Opposite of (-${q.magnitude}/${q.denominator})`
    : wholePrompt[q.mode](q.magnitude);
}
function answer(q: Question): Answer {
  if (q.mode === "opposite-fraction") return key(simplestText({ top: q.magnitude, bottom: q.denominator }));
  return key(String(q.mode === "position" || q.mode === "opposite-positive" ? -q.magnitude : q.magnitude));
}

function list({ magnitude, denominator, mode }: Limits): Question[] {
  const questions: Question[] = [];
  for (let n = magnitude.min; n <= magnitude.max; n++) {
    for (const whole of wholeForms) {
      if (mode === "any" || mode === whole || (mode === "position-both" && whole === "position")) {
        questions.push({ mode: whole, magnitude: n });
      }
    }
    if (mode === "position-both" || mode === "position-right") questions.push({ mode: "position-right", magnitude: n });
    if (mode === "any" || mode === "opposite-fraction") {
      for (let bottom = Math.max(n + 1, denominator.min); bottom <= denominator.max; bottom++) {
        questions.push({ mode: "opposite-fraction", magnitude: n, denominator: bottom });
      }
    }
  }
  return questions;
}

function readQuestion(text: string): Question | null {
  const fraction = /^Opposite of \(-([1-9]\d?)\/([1-9]\d?)\)$/.exec(text);
  if (fraction) {
    const [magnitude, denominator] = fraction.slice(1).map(Number);
    return within(magnitude, bounds.magnitude) && within(denominator, bounds.denominator) && magnitude < denominator
      ? { mode: "opposite-fraction", magnitude, denominator } : null;
  }
  const [first] = text.match(/[1-9]\d?/) ?? [];
  const magnitude = Number(first);
  if (!within(magnitude, bounds.magnitude)) return null;
  const mode = [...wholeForms, "position-right" as const].find(form => wholePrompt[form](magnitude) === text);
  return mode ? { mode, magnitude } : null;
}

export const signedRewrite: Shape<Limits, Question> = {
  id: "int.signed-rewrite",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { mode: forms }), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: q => forms.indexOf(q.mode) * 100 + q.magnitude,
    width: q => prompt(q).length * 10 + answer(q).parts[0].value.length,
  }),
  answer,
  face: q => expressionFace(prompt(q)),
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text) return null;
    const question = readQuestion(text);
    if (!question) return null;
    const numeric = question.mode === "position" ? `0 - ${question.magnitude}` : question.mode === "position-right" ? String(question.magnitude)
      : text.replace(/^Opposite of /, "-").replaceAll("+", "");
    const value = valueOf(numeric);
    if (!value) return null;
    const result = simplestOf({ top: value.top < BigInt(0) ? -value.top : value.top, bottom: value.bottom });
    return result === null ? null : { question, answer: key((value.top < BigInt(0) ? "-" : "") + result) };
  },
  steps(q) {
    const n = q.magnitude;
    const beginning = q.mode === "opposite-fraction" ? `0 - (-${n}/${q.denominator})`
      : q.mode === "keep-positive" || q.mode === "position-right" ? `0 + ${n}`
      : q.mode === "opposite-negative" ? `0 - (-${n})` : `0 - ${n}`;
    const result = answer(q).parts[0].value;
    return [`${beginning} = ${result}`, result].map(text => ({ text, marks: [] }));
  },
};
