import { answerLine, type Answer } from "../contract";
import { readLevel9Line } from "../level-9-linear";
import { fraction, expressionFace, type Fraction } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["through", "negative", "fractional", "point-slope", "parallel", "horizontal", "vertical"] as const;
const pointSlopeAlternate = "point-slope-alternate";
type Mode = typeof modes[number] | typeof pointSlopeAlternate;
type Limits = { mode: Mode | "any"; offset: Range };
type Question = { mode: Mode; offset: number };
const offsets = { min: -3, max: 3 };
const signed = (n: number) => n === 0 ? "" : n < 0 ? String(n) : "+" + n;
const numberText = ({ top, bottom }: Fraction) => bottom === 1 ? String(top) : `${top}/${bottom}`;

function line(m: Fraction, b: Fraction) {
  const slope = m.top === 0 ? "" : m.bottom === 1 && Math.abs(m.top) === 1 ?
    (m.top < 0 ? "-x" : "x") : numberText(m) + "x";
  return "y=" + slope + (slope && b.top === 0 ? "" : (slope && b.top > 0 ? "+" : "") + numberText(b));
}

function points({ mode, offset }: Question) {
  switch (mode) {
    case "through": return [0, offset, 2, offset + 4] as const;
    case "negative": return [-4, offset - 5, -2, offset - 3] as const;
    case "fractional": return [-2, offset - 3, 4, offset] as const;
    case "horizontal": return [-2, offset, 3, offset] as const;
    case "vertical": return [offset + 4, -2, offset + 4, 3] as const;
    case pointSlopeAlternate: return [2, offset + 6, 3, offset + 9] as const;
    case "point-slope": return [1, offset + 2, 2, offset + 4] as const;
    case "parallel": return [-1, offset - 3, 1, offset + 3] as const;
  }
}

function rule(q: Question) {
  const [x, y, u, v] = points(q);
  if (x === u) return { value: `x=${x}`, slope: null };
  const slope = fraction(v - y, u - x);
  return { value: line(slope, fraction(y * slope.bottom - x * slope.top, slope.bottom)), slope };
}

const pair = (x: number, y: number) => `(${x}, ${y})`;
function prompt(q: Question) {
  const [x, y, u, v] = points(q);
  if (q.mode === "point-slope" || q.mode === pointSlopeAlternate) {
    return `Slope ${q.mode === pointSlopeAlternate ? 3 : 2} through ${pair(x, y)}`;
  }
  if (q.mode === "parallel") return `Parallel to y=3x${signed(q.offset + 1)} through ${pair(x, y)}`;
  return `${pair(x, y)} and ${pair(u, v)}`;
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "line-equation", value }] });
const answer = (q: Question) => key(rule(q).value);
const list = ({ mode, offset }: Limits): Question[] => (mode === "any" ? modes : [mode])
  .flatMap(form => Array.from({ length: offset.max - offset.min + 1 }, (_, i) => ({ mode: form, offset: offset.min + i })));

export const fullLineEquation: Shape<Limits, Question> = {
  id: "line.full-equation", version: 1, answerKind: "line-equation",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { offset: offsets }, { mode: [...modes, pointSlopeAlternate, "any"] }), limits => list(limits).length),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }),
    form: q => q.mode,
    width: q => 20 * prompt(q).length + rule(q).value.length,
    difficulty: q => [...modes, pointSlopeAlternate].indexOf(q.mode) + 1,
  }),
  face: q => expressionFace(prompt(q)),
  answer,
  steps(q) {
    const [x, y] = points(q);
    const { slope } = rule(q);
    const work = slope ? `Use slope ${numberText(slope)} and substitute ${pair(x, y)} to find the intercept.` :
      `Both points have x-coordinate ${x}.`;
    return [{ text: work, marks: [] }, { text: answerLine(answer(q)), marks: [] }];
  },
  solveAgain(rows) {
    const print = expressionOf(rows);
    if (!print) return null;
    const given = /^(?:Slope ([23])|Parallel to (y=3x(?:[+-]\d+)?)) through \((-?\d+), (-?\d+)\)$/.exec(print);
    if (given) {
      const [, slope, parallel, xText, yText] = given;
      const [x, y, m] = [Number(xText), Number(yText), slope ? Number(slope) : 3];
      const question: Question = { mode: parallel ? "parallel" : m === 3 ? pointSlopeAlternate : "point-slope", offset: y - m * x };
      if (question.offset < offsets.min || question.offset > offsets.max || prompt(question) !== print) return null;
      const value = readLevel9Line(`${m}x-y=${m * x - y}`)?.value;
      return value ? { question, answer: key(value) } : null;
    }
    const printed = /^\((-?\d+), (-?\d+)\) and \((-?\d+), (-?\d+)\)$/.exec(print);
    if (!printed) return null;
    const [x, y, u, v] = printed.slice(1).map(Number);
    const mode = x === u ? "vertical" : y === v ? "horizontal" : x === 0 ? "through" : x === -4 ? "negative" : "fractional";
    const offset = mode === "vertical" ? x - 4 : mode === "negative" ? y + 5 : mode === "fractional" ? v : y;
    const question = { mode, offset } as const;
    if (offset < offsets.min || offset > offsets.max || prompt(question) !== print) return null;
    const dx = u - x, dy = v - y;
    const value = dx === 0 ? `x=${x}` : readLevel9Line(`${signed(dy).replace(/^\+/, "") || "0"}x-${dx}y=${dy * x - dx * y}`)?.value;
    return value ? { question, answer: key(value) } : null;
  },
};
