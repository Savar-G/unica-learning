import type { Answer } from "../contract";
import { PLACEMENT_AXES, type GraphSpec } from "../graph-spec";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, wholeFields, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

export function parabolaGridAxes(question: unknown) {
  const q = wholeFields(question, ["linear", "constant"]);
  return q ? parabolaGridSpec(q).axes : null;
}

interface Limits { x: Range; y: Range }
interface Question { linear: number; constant: number }
const bounds = { min: -6, max: 6 };
function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (let x = limits.x.min; x <= limits.x.max; x++) {
    for (let y = limits.y.min; y <= limits.y.max; y++) questions.push({ linear: -2 * x || 0, constant: x * x + y });
  }
  return questions;
}
const offset = (n: number) => n === 0 ? "" : n > 0 ? `+${n}` : String(n);
const prompt = (q: Question) => `Graph y=x^2${q.linear ? offset(q.linear) + "x" : ""}${offset(q.constant)}; vertex`;
const key = (x: number, y: number): Answer => ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] });
export function parabolaGridSpec({ linear, constant }: Question): GraphSpec {
  const h = -linear / 2;
  return { axes: PLACEMENT_AXES, lines: [], parabola: { a: 1, h, k: constant - h * h }, points: [] };
}
function answer(question: Question) {
  const { h, k } = parabolaGridSpec(question).parabola!;
  return key(h, k);
}

export const parabolaGrid: Shape<Limits, Question> = {
  id: "graph.parabola-grid", version: 1, answerKind: "solution-pair",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { x: bounds, y: bounds }, {}), l => list(l).length),
  ...smallSpace({ list, item: question => ({ question, answer: answer(question) }),
    difficulty: q => Math.abs(q.linear) + Math.abs(q.constant), width: q => prompt(q).length }),
  answer, face: q => expressionFace(prompt(q)),
  steps(question) {
    const { linear, constant } = question, { h: x, k: y } = parabolaGridSpec(question).parabola!;
    return [`(${linear}) ÷ 2 = ${-x}`, `(${-x}) × (${-x}) = ${x*x}`, `0 - (${-x}) = ${x}`, `(${constant}) - ${x*x} = ${y}`, `(${x}, ${y})`].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^Graph y=x\^2(?:([+-][1-9]\d?)x)?([+-][1-9]\d?)?; vertex$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const linear = Number(match[1] ?? 0), constant = Number(match[2] ?? 0);
    const height = (x: number) => x*x + linear*x + constant;
    for (let x = bounds.min; x <= bounds.max; x++) {
      const y = height(x);
      if (height(x-1) === height(x+1) && y >= bounds.min && y <= bounds.max) {
        return { question: { linear, constant }, answer: { parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] } };
      }
    }
    return null;
  },
};
