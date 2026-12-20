import { answerLine, type Answer, type AnswerPartKind, type FieldsFace } from "../contract";
import { readLevel9Line } from "../level-9-linear";
import { fraction, simplestText } from "./fraction";
import { readLimitFields, readLimitsThat, within, type Item, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["points", "standard", "intercepts", "horizontal", "vertical"] as const;
type Mode = typeof modes[number];
type Limits = { mode: Mode | "any"; rise: Range; zero: Range };
type Question = { mode: Mode; rise: number; zero: number };
const bounds = { rise: { min: -3, max: 3 }, zero: { min: -3, max: 3 } };

const pair = (x: number, y: number) => `(${x}, ${y})`;
const sign = (n: number) => n < 0 ? String(n) : n > 0 ? "+" + n : "";
const term = (m: number, variable = "x") => m === 1 ? variable : m === -1 ? "-" + variable : String(m) + variable;
const fractionText = (a: number, b: number) => {
  const value = fraction(a, b);
  return value.bottom === 1 ? String(value.top) : `${value.top}/${value.bottom}`;
};
const slopeAnswer = (n: number, d: number) => (n < 0 ? "-" : "") + simplestText(fraction(Math.abs(n), d));
const labels: Record<Mode, string[]> = {
  points: ["Slope", "Rule"],
  standard: ["Rule", "x-int.", "y-int."],
  intercepts: ["x-int.", "y-int."],
  horizontal: ["x = 2"],
  vertical: ["y = -2"],
};

function line(m: number, b: number, d: number) {
  const slope = fractionText(m, d), intercept = fractionText(b, d);
  const xTerm = slope === "1" ? "x" : slope === "-1" ? "-x" : slope + "x";
  return "y=" + xTerm + (b === 0 ? "" : b > 0 ? "+" + intercept : intercept);
}

function prompt({ mode, rise, zero }: Question) {
  const b = -rise * zero;
  if (mode === "points") return `(-2,${b - rise}), (2,${b + rise})`;
  if (mode === "standard") return `${term(rise)}-y=${-b || 0}`;
  if (mode === "intercepts") return `y=${term(rise)}${sign(b)}`;
  return mode === "horizontal" ? `Draw y=${zero}` : `Draw x=${zero}`;
}

function key(values: readonly (readonly [AnswerPartKind, string])[]): Answer {
  return { parts: values.map(([kind, value], i) => ({ name: `blank-${i + 1}`, kind, value })) };
}

function answer({ mode, rise, zero }: Question): Answer {
  const b = -rise * zero || 0;
  if (mode === "points") return key([["fraction", slopeAnswer(rise, 2)], ["line-equation", line(rise, 2 * b, 2)]]);
  if (mode === "horizontal") return key([["ordered-coordinates", pair(2, zero)]]);
  if (mode === "vertical") return key([["ordered-coordinates", pair(zero, -2)]]);
  const intercepts = [["ordered-coordinates", pair(zero, 0)], ["ordered-coordinates", pair(0, b)]] as const;
  return key(mode === "standard" ? [["line-equation", line(rise, b, 1)], ...intercepts] : intercepts);
}

function face(q: Question): FieldsFace {
  return { kind: "fields", prompt: prompt(q), graphing: q.mode === "points" || q.mode === "vertical" || q.mode === "horizontal",
    rows: labels[q.mode].map((label, i) => ({ label, blank: `blank-${i + 1}` })) };
}

function valid(q: Question) {
  if (!within(q.rise, bounds.rise) || !within(q.zero, bounds.zero)) return false;
  if (q.mode === "vertical" || q.mode === "horizontal") return q.rise === 0;
  const y = Math.abs(q.rise * q.zero);
  return q.rise !== 0 && (q.mode !== "points" || y + Math.abs(q.rise) <= 6);
}

function list({ mode, rise, zero }: Limits): Question[] {
  const questions: Question[] = [];
  for (const form of modes) {
    if (mode !== "any" && form !== mode) continue;
    for (let m = rise.min; m <= rise.max; m++) for (let x = zero.min; x <= zero.max; x++) {
      const q = { mode: form, rise: m, zero: x };
      if (valid(q)) questions.push(q);
    }
  }
  return questions;
}

const work: Record<Mode, string> = {
  points: "Use the rise and run for the slope. Substitute a point to find the y-intercept.",
  standard: "Isolate y. For each intercept, set the other coordinate to zero.",
  intercepts: "Set x to zero for the y-intercept and set y to zero for the x-intercept.",
  horizontal: "The y-coordinate is fixed. Use the x-coordinate requested in the box.",
  vertical: "The x-coordinate is fixed. Use the y-coordinate requested in the box.",
};

function readPrinted(text: string, rows: readonly string[]): Item<Question> | null {
  const lineFromPoints = /^\(-2,(-?\d)\), \(2,(-?\d)\)$/.exec(text);
  if (lineFromPoints) {
    const first = Number(lineFromPoints[1]), second = Number(lineFromPoints[2]);
    const rise = (second - first) / 2, b = (first + second) / 2;
    const equation = readLevel9Line(`${rise}x-2y=${-2 * b}`);
    if (!equation) return null;
    return { question: { mode: "points", rise, zero: -b / rise || 0 } as const,
      answer: key([["fraction", slopeAnswer(second - first, 4)], ["line-equation", equation.value]]) };
  }
  const fixed = /^Draw (x|y)=(-?\d)$/.exec(text);
  if (fixed) {
    const zero = Number(fixed[2]);
    const mode = fixed[1] === "x" ? "vertical" : "horizontal";
    return { question: { mode, rise: 0, zero },
      answer: key([["ordered-coordinates", mode === "vertical" ? pair(zero, -2) : pair(2, zero)]]) };
  }
  const line = readLevel9Line(text);
  const values = line && /^y=(-?[23]?)x([+-]\d+)?$/.exec(line.value);
  if (!line || !values) return null;
  const rise = values[1] === "-" ? -1 : Number(values[1] || 1);
  const b = Number(values[2] ?? 0);
  const zero = -b / rise || 0;
  const mode = rows.length === 3 ? "standard" : "intercepts";
  const intercepts = [["ordered-coordinates", pair(zero, 0)], ["ordered-coordinates", pair(0, b)]] as const;
  return { question: { mode, rise, zero }, answer: key(mode === "standard" ? [["line-equation", line.value], ...intercepts] : intercepts) };
}

const width = (q: Question) => Math.max(...answer(q).parts.map(part => part.value.length));

export const lineResponses: Shape<Limits, Question> = {
  id: "line.responses", version: 1, answerKind: "line-responses",
  readLimits: raw => readLimitsThat(readLimitFields(raw, bounds, { mode: [...modes, "any"] }), l => list(l).length),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }),
    form: q => `${q.mode}/${width(q)}`, difficulty: q => Math.abs(q.rise) + Math.abs(q.zero),
    width: q => 100 * width(q) + prompt(q).length,
  }),
  face,
  answer,
  steps: q => [work[q.mode], answerLine(answer(q))].map(text => ({ text, marks: [] })),
  solveAgain([text, ...rows]) {
    const read = text ? readPrinted(text, rows) : null;
    if (!read || !valid(read.question) || prompt(read.question) !== text) return null;
    const expected = labels[read.question.mode];
    return rows.length === expected.length && rows.every((row, i) => row === expected[i] + "□") ? read : null;
  },
};
