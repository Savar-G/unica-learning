import type { Answer } from "../contract";
import { fraction, expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["odd", "scaled", "negative"] as const;
type Mode = typeof modes[number];
type Question = { mode: Mode; twiceX: number; constant: number };
type Limits = { mode: Mode | "any"; twiceX: Range; constant: Range };
const bounds = { twiceX: { min: -5, max: 5 }, constant: { min: -5, max: 5 } };
const signed = (text: string) => text.startsWith("-") ? text : "+" + text;
const exact = (n: number, d = 1) => {
  const { top, bottom } = fraction(n, d);
  return bottom === 1 ? String(top) : `${top}/${bottom}`;
};
const offsets = (n: number, d = 1) => n === 0 ? "" : signed(exact(n, d));
const lead = (a: number) => a === 1 ? "" : a === -1 ? "-" : String(a);
const valid = ({ mode, twiceX }: Question) => mode === "odd" ? Math.abs(twiceX) % 2 === 1 : twiceX % 2 === 0;
const coefficient = (mode: Mode) => mode === "scaled" ? 2 : mode === "negative" ? -1 : 1;

export function canonicalVertexForm(raw: string): string | null {
  const text = raw.trim().replace(/−/g, "-").replaceAll("²", "^2").replace(/\s/g, "");
  const fields = /^y=(-|[-]?[2-9])?\(x([+-][1-9]\d*(?:\/[1-9]\d*)?)?\)\^2([+-][1-9]\d*(?:\/[1-9]\d*)?)?$/.exec(text);
  if (!fields) return null;
  const normalized = fields.slice(2).map(value => {
    if (!value) return "";
    const [n, d = 1] = value.split("/").map(Number);
    if (![n, d].every(Number.isSafeInteger)) return null;
    return offsets(n, d);
  });
  return normalized.includes(null) ? null : `y=${fields[1] ?? ""}(x${normalized[0]})^2${normalized[1]}`;
}

function quadratic(q: Question) {
  const a = coefficient(q.mode), b = -a * q.twiceX;
  const linearTerm = b === 0 ? "" : b === 1 ? "+x" : b === -1 ? "-x" : signed(String(b)) + "x";
  return `y=${lead(a)}x^2${linearTerm}${offsets(q.constant)}`;
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "vertex-equation", value }] });
const answer = (q: Question) => {
  const a = coefficient(q.mode);
  return key(`y=${lead(a)}(x${offsets(-q.twiceX, 2)})^2${offsets(4 * q.constant - a * q.twiceX ** 2, 4)}`);
};
const list = ({ mode, twiceX, constant }: Limits): Question[] => {
  const allowed = modes.filter(m => mode === "any" || m === mode);
  return allowed.flatMap(form => {
    const questions: Question[] = [];
    for (let x = twiceX.min; x <= twiceX.max; x++) for (let c = constant.min; c <= constant.max; c++) {
      const q = { mode: form, twiceX: x, constant: c };
      if (valid(q)) questions.push(q);
    }
    return questions;
  });
};

export const completeSquareVertex: Shape<Limits, Question> = {
  id: "parabola.complete-square", version: 1, answerKind: "vertex-equation",
  readLimits: raw => readLimitsThat(readLimitFields(raw, bounds, { mode: [...modes, "any"] }), l => list(l).length),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }),
    difficulty: q => 12 * modes.indexOf(q.mode) + Math.abs(q.twiceX) + Math.abs(q.constant),
    form: q => `${q.mode}/${answer(q).parts[0].value.length}`,
    width: q => 100 * answer(q).parts[0].value.length + quadratic(q).length,
  }),
  answer,
  face: q => expressionFace(quadratic(q)),
  steps(q) {
    const half = exact(-q.twiceX, 2), square = exact(q.twiceX ** 2, 4);
    return [`After factoring out the leading coefficient, half the linear coefficient is ${half}. Its square is ${square}.`,
      answer(q).parts[0].value].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const found = /^y=([2-]|)x\^2(?:([+-])([1-9]\d*)?x)?([+-]\d+)?$/.exec(expressionOf(rows) ?? "");
    if (!found) return null;
    const a = found[1] === "-" ? -1 : Number(found[1] || 1);
    const b = found[2] ? Number(found[2] + (found[3] || "1")) : 0, c = Number(found[4] ?? 0);
    const twiceX = -b / a || 0;
    const mode = a === 2 ? "scaled" : a === -1 ? "negative" : "odd";
    const q = { mode, twiceX, constant: c } satisfies Question;
    if (![a, b, c, twiceX].every(Number.isSafeInteger) || !within(c, bounds.constant) || !within(twiceX, bounds.twiceX) || !valid(q)) return null;
    const output = `y=${lead(a)}(x${offsets(b, 2 * a)})^2${offsets(4 * a * c - b ** 2, 4 * a)}`;
    return { question: q, answer: key(output) };
  },
};
