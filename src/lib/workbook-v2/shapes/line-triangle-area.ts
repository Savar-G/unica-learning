import { answerLine, type Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { isRecord } from "../fields";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { slope: Range; base: Range; intercept?: Range }
interface Question { slope: number; base: number; intercept?: number }

const slopes = { min: 1, max: 3 };
const bases = { min: 2, max: 16 };
const areaUnit = "sq units";

function list({ slope, base, intercept }: Limits): Question[] {
  const questions: Question[] = [];
  for (let m = slope.min; m <= slope.max; m++) {
    for (let b = base.min; b <= base.max; b++) {
      for (let c = intercept?.min ?? 0; c <= (intercept?.max ?? 0); c++) {
        if ((b - c) % (m + 1) === 0) questions.push({ slope: m, base: b, ...(c !== 0 && { intercept: c }) });
      }
    }
  }
  return questions;
}

function prompt({ slope, base, intercept = 0 }: Question): string {
  const rising = slope === 1 ? "x" : `${slope}x`;
  return `Area (${areaUnit}) y=${rising}${intercept ? "+" + intercept : ""},y=${base}-x,y=0`;
}

const key = (value: number): Answer => ({
  parts: [{ name: "answer", kind: "quantity", value: String(value), unit: areaUnit }],
});
const crossing = ({ slope, base, intercept = 0 }: Question) => (base - intercept) / (slope + 1);
const answer = (question: Question) => {
  const { base, slope, intercept = 0 } = question;
  return key((base + intercept / slope) * (slope * crossing(question) + intercept) / 2);
};

export const lineTriangleArea: Shape<Limits, Question> = {
  id: "line.triangle-area",
  version: 1,
  answerKind: "quantity",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { slope: slopes, base: bases, ...(isRecord(raw) && Object.hasOwn(raw, "intercept") && { intercept: { min: 1, max: 1 } }) }, {}),
    limits => list(limits).length,
  ),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ slope, base }) => base + slope,
    width: question => prompt(question).length,
  }),
  face: question => expressionFace(prompt(question)),
  answer,
  steps(question) {
    const { slope, base, intercept = 0 } = question;
    const x = crossing(question);
    const height = slope * x + intercept;
    const solved = answer(question);
    const run = intercept === 0 ? String(base) : `(${base} - ${intercept})`;
    const rise = intercept === 0 ? `${slope} × ${x}` : `${slope} × ${x} + ${intercept}`;
    return [
      `${run} ÷ (${slope} + 1) = ${x}`,
      `${rise} = ${height}`,
      `${base + intercept / slope} × ${height} ÷ 2 = ${solved.parts[0].value}`,
      answerLine(solved),
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^Area \(sq units\) y=([23]?)x(\+1)?,y=([1-9]|1[0-6])-x,y=0$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const slope = Number(match[1] || 1), intercept = match[2] ? 1 : 0, base = Number(match[3]);
    if (base < bases.min) return null;
    for (let x = 1; x < base; x++) {
      const y = base - x;
      if (slope * x + intercept === y) return { question: { slope, base, ...(intercept !== 0 && { intercept }) }, answer: key((base + intercept / slope) * y / 2) };
    }
    return null;
  },
};
