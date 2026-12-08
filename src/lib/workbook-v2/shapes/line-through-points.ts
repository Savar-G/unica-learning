import { type Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Response = "slope" | "equation";
interface Limits { slope: Range; startY: Range }
interface Question { slope: number; startY: number }
const bounds = { min: -6, max: 6 };

function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (let slope = limits.slope.min; slope <= limits.slope.max; slope++) {
    for (let startY = limits.startY.min; startY <= limits.startY.max; startY++) questions.push({ slope, startY });
  }
  return questions;
}
function algebra(m: number, b: number): string {
  if (!m) return String(b);
  const term = m === 1 ? "x" : m === -1 ? "-x" : m + "x";
  return term + (b > 0 ? "+" + b : b < 0 ? String(b) : "");
}

function throughPoints(response: Response): Shape<Limits, Question> {
  const kind = response === "slope" ? "signed-number" : "simplified-expression";
  const label = response === "slope" ? "slope" : "y";
  const key = (m: number, b: number): Answer => ({ parts: [{ name: "answer", kind, value: response === "slope" ? String(m) : algebra(m, b) }] });
  function answer({ slope, startY }: Question) {
    return key(slope, startY - slope * (startY < 0 ? -3 : 0));
  }
  function prompt({ slope, startY }: Question) {
    const x = startY < 0 ? -3 : 0;
    return `Graph (${x},${startY}), (${x+2},${startY+2*slope}); ${label}`;
  }
  return {
    id: response === "slope" ? "graph.line-slope" : "line.equation", version: 1, answerKind: kind,
    readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { slope: bounds, startY: bounds }, {}), l => list(l).length),
    ...smallSpace({ list, item: question => ({question, answer: answer(question)}),
      width: q => prompt(q).length, difficulty: q => Math.abs(q.slope) + Math.abs(q.startY) }),
    answer, face: q => expressionFace(prompt(q)),
    steps(q) {
      const x = q.startY < 0 ? -3 : 0, y = q.startY + 2*q.slope;
      const work = [`((${y}) - (${q.startY})) ÷ ((${x+2}) - (${x})) = ${q.slope}`];
      if (response === "equation") work.push(`(${q.startY}) - (${q.slope}) × (${x}) = ${q.startY-q.slope*x}`);
      return [...work, answer(q).parts[0].value].map(text => ({text, marks: []}));
    },
    solveAgain(rows) {
      const match = /^Graph \((-?\d+),(-?\d+)\), \((-?\d+),(-?\d+)\); (slope|y)$/.exec(expressionOf(rows) ?? "");
      if (!match || match[5] !== label) return null;
      const [x1,y1,x2,y2] = match.slice(1,5).map(Number);
      if (Math.abs(y1)>6 || x1 !== (y1 < 0 ? -3 : 0) || x2 !== x1+2) return null;
      const slope = (y2 - y1) / (x2 - x1);
      if (!Number.isInteger(slope) || Math.abs(slope) > 6) return null;
      const question = { slope, startY: y1 };
      if (match[5] === "slope") {
        return { question, answer: { parts: [{ name: "answer", kind: "signed-number", value: String(slope) }] } };
      }
      const intercept = y2 - slope * x2;
      const terms: string[] = [];
      if (slope) terms.push(String(slope).replace(/^(-?)1$/, "$1") + "x");
      if (intercept || !terms.length) terms.push(String(intercept));
      const value = terms.join("+").replace("+-", "-");
      return { question, answer: { parts: [{ name: "answer", kind: "simplified-expression", value }] } };
    },
  };
}
export const lineSlope = throughPoints("slope");
export const lineEquation = throughPoints("equation");
