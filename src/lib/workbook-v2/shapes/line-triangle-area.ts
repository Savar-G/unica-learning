import { answerLine, type Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { slope: Range; base: Range }
interface Question { slope: number; base: number }

const slopes = { min: 1, max: 3 };
const bases = { min: 2, max: 16 };

function list({ slope, base }: Limits): Question[] {
  const questions: Question[] = [];
  for (let m = slope.min; m <= slope.max; m++) {
    for (let b = base.min; b <= base.max; b++) {
      if (b % (m + 1) === 0) questions.push({ slope: m, base: b });
    }
  }
  return questions;
}

function prompt({ slope, base }: Question): string {
  const rising = slope === 1 ? "x" : `${slope}x`;
  return `Area (sq units) y=${rising},y=${base}-x,y=0`;
}

const key = (value: number): Answer => ({
  parts: [{ name: "answer", kind: "quantity", value: String(value), unit: value === 1 ? "square unit" : "square units" }],
});
const crossing = ({ slope, base }: Question) => base / (slope + 1);
const answer = (question: Question) => key(question.base * question.slope * crossing(question) / 2);

export const lineTriangleArea: Shape<Limits, Question> = {
  id: "line.triangle-area",
  version: 1,
  answerKind: "quantity",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { slope: slopes, base: bases }, {}),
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
    const { slope, base } = question;
    const x = crossing(question);
    const height = slope * x;
    const solved = answer(question);
    return [
      `${base} ÷ (${slope} + 1) = ${x}`,
      `${slope} × ${x} = ${height}`,
      `${base} × ${height} ÷ 2 = ${solved.parts[0].value}`,
      answerLine(solved),
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^Area \(sq units\) y=([23]?)x,y=([1-9]|1[0-6])-x,y=0$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const slope = Number(match[1] || 1), base = Number(match[2]);
    if (base < bases.min) return null;
    // Recompute the crossing from the printed line values and use the vertices' determinant.
    for (let x = 1; x < base; x++) {
      const y = base - x;
      if (slope * x === y) return { question: { slope, base }, answer: key(base * y / 2) };
    }
    return null;
  },
};
