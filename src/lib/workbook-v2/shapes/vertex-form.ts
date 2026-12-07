import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { x: Range; y: Range; twiceScale: Range }
interface Question { x: number; y: number; twiceScale: number }
const coordinate = { min: -4, max: 4 };
function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (let x = limits.x.min; x <= limits.x.max; x++) {
    for (let y = limits.y.min; y <= limits.y.max; y++) {
      for (let twiceScale = limits.twiceScale.min; twiceScale <= limits.twiceScale.max; twiceScale++) {
        if (twiceScale !== 0) questions.push({ x, y, twiceScale });
      }
    }
  }
  return questions;
}
const signed = (n: number) => n > 0 ? "+" + n : n < 0 ? String(n) : "";
function prompt({ x, y, twiceScale }: Question) {
  const odd = twiceScale % 2 !== 0;
  const numerator = odd ? twiceScale : twiceScale / 2;
  const factor = numerator === 1 ? "" : numerator === -1 ? "-" : String(numerator);
  const square = x === 0 ? "x^2" : `(x${signed(-x)})^2`;
  return `Graph y=${factor}${square}${odd ? "/2" : ""}${signed(y)}; vertex`;
}
const answer = ({ x, y }: Question): Answer => ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] });

export const vertexForm: Shape<Limits, Question> = {
  id: "graph.vertex-form", version: 1, answerKind: "solution-pair",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { x: coordinate, y: coordinate, twiceScale: coordinate }, {}), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: answer(question) }),
    difficulty: q => Math.abs(q.x) + Math.abs(q.y) + Math.abs(q.twiceScale), width: q => prompt(q).length }),
  answer, face: q => expressionFace(prompt(q)),
  steps({ x, y, twiceScale }) {
    return [`0 - (${-x}) = ${x}`, `(${twiceScale}) ÷ 2 × 0 + (${y}) = ${y}`, `(${x}, ${y})`].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^Graph y=(-?[23]?)?(?:x|\(x([+-][1-4])\))\^2(\/2)?([+-][1-4])?; vertex$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const coefficient = match[1] === "-" ? -1 : Number(match[1] || 1);
    const twiceScale = match[3] ? coefficient : 2 * coefficient;
    if (Math.abs(twiceScale) > 4 || (match[3] && coefficient % 2 === 0)) return null;
    const x = Number(match[2] ?? 0) * -1 || 0, y = Number(match[4] ?? 0);
    return { question: { x, y, twiceScale }, answer: { parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] } };
  },
};
