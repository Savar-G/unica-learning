import type { Answer, AnswerKind } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits {
  mode: string;
  x: Range;
  y: Range;
}
interface Question {
  mode: string;
  x: number;
  y: number;
}

const coordinates = { min: -4, max: 4 };
const vertexModes = ["scaled", "downward", "half"] as const;
const featureModes = ["extreme", "axis"] as const;
const offsets = (n: number) => n === 0 ? "" : n > 0 ? `+${n}` : String(n);
const half = (twice: number) => twice % 2 === 0 ? String(twice / 2) : `${twice}/2`;
const signedHalf = (twice: number) => twice === 0 ? "" : (twice > 0 ? "+" : "") + half(twice);
const axis = (x: number) => x === 0 ? "x^2" : `(x${offsets(-x)})^2`;
const linear = (x: number) => x === 0 ? "" : x === 1 ? "+x" : x === -1 ? "-x" : offsets(x) + "x";
const t = (x: number | string) => `(${x})`;
const twiceA = (mode: string) => mode === "scaled" ? 4 : mode === "downward" ? -2 : 1;
const twiceExtremeA = (y: number) => y % 2 === 0 ? 2 : -2;

function expanded(a2: number, x: number, y: number) {
  const term = a2 === 4 ? "2x^2" : a2 === -2 ? "-x^2" : a2 === 1 ? "x^2/2" : "x^2";
  return term + linear(-a2 * x) + signedHalf(a2 * x * x + 2 * y);
}

function vertexText({ mode, x, y }: Question) {
  return `Vertex of y=${expanded(twiceA(mode), x, y)}`;
}

function featureText({ mode, x, y }: Question) {
  if (mode === "axis") return `Axis of y=3${axis(x)}${offsets(y)}, x`;
  const a2 = twiceExtremeA(y);
  return `${a2 > 0 ? "Min" : "Max"} of y=${expanded(a2, x, y)}`;
}

function vertexWork(x: number, y: number, a2: number) {
  const coefficient = half(a2);
  const slope = -a2 * x;
  const constant = half(a2 * x * x + 2 * y);
  return [
    `${a2 * x} ÷ ${t(a2)} = ${x}`,
    `${t(coefficient)} × ${t(x)} × ${t(x)} + ${t(slope)} × ${t(x)} + ${t(constant)} = ${y}`,
  ];
}

const parseTerm = (v: string | undefined) => v ? (v.endsWith("/2") ? Number(v.slice(0, -2)) : 2 * Number(v)) : 0;

function vertexOf(expression: string): { x: number; y: number; a2: number } | null {
  const match = /^(2x\^2|-x\^2|x\^2\/2|x\^2)(?:([+-](?:[1-9]\d*)?)x)?([+-][1-9]\d*(?:\/2)?)?$/.exec(expression);
  if (!match) return null;
  const a2 = match[1] === "2x^2" ? 4 : match[1] === "-x^2" ? -2 : match[1] === "x^2/2" ? 1 : 2;
  const linearTerm = match[2];
  const b2 = parseTerm(linearTerm?.length === 1 ? linearTerm + "1" : linearTerm), c2 = parseTerm(match[3]);
  if (match[3]?.endsWith("/2") && (a2 !== 1 || c2 % 2 === 0)) return null;
  const height = (x: number) => a2 * x * x + b2 * x + c2;
  for (let x = coordinates.min; x <= coordinates.max; x++) {
    const y = height(x) / 2;
    if (height(x - 1) === height(x + 1) && Number.isInteger(y) && y >= coordinates.min && y <= coordinates.max)
      return { x, y, a2 };
  }
  return null;
}

interface Form {
  id: string;
  modes: readonly string[];
  kind: AnswerKind;
  text(q: Question): string;
  value(q: Question): string;
  steps(q: Question): string[];
  read(text: string): { question: Question; answer: Answer } | null;
}

const pair = (x: number, y: number) => `(${x}, ${y})`;
const vertexForm: Form = {
  id: "parabola.vertex",
  modes: vertexModes,
  kind: "solution-pair",
  text: vertexText,
  value: (q) => pair(q.x, q.y),
  steps: (q) => vertexWork(q.x, q.y, twiceA(q.mode)),
  read(text) {
    if (!text.startsWith("Vertex of y=")) return null;
    const result = vertexOf(text.slice("Vertex of y=".length));
    if (!result || result.a2 === 2) return null;
    const { x, y, a2 } = result;
    const mode = a2 === 4 ? "scaled" : a2 === -2 ? "downward" : "half";
    return { question: { mode, x, y }, answer: { parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] } };
  },
};
const featureForm: Form = {
  id: "parabola.feature",
  modes: featureModes,
  kind: "signed-number",
  text: featureText,
  value: (q) => String(q.mode === "axis" ? q.x : q.y),
  steps(q) {
    return q.mode === "axis" ? [`0 - ${t(-q.x || 0)} = ${q.x}`] : vertexWork(q.x, q.y, twiceExtremeA(q.y));
  },
  read(text) {
    const axis = /^Axis of y=3(?:x|\(x([+-][1-4])\))\^2([+-][1-4])?, x$/.exec(text);
    if (axis) {
      const x = -Number(axis[1] ?? 0) || 0;
      return { question: { mode: "axis", x, y: Number(axis[2] ?? 0) }, answer: { parts: [{ name: "x", kind: "signed-number", value: String(x) }] } };
    }
    const target = /^(Min|Max) of y=(.+)$/.exec(text);
    if (!target) return null;
    const result = vertexOf(target[2]);
    if (!result) return null;
    const { x, y, a2 } = result;
    if (a2 !== (target[1] === "Min" ? 2 : -2) || a2 !== (y % 2 === 0 ? 2 : -2)) return null;
    return { question: { mode: "extreme", x, y }, answer: { parts: [{ name: "answer", kind: "signed-number", value: String(y) }] } };
  },
};

function parabola(form: Form): Shape<Limits, Question> {
  const { id, modes, kind, text, value } = form;
  const answer = (q: Question): Answer => ({ parts: [{ name: q.mode === "axis" ? "x" : "answer", kind, value: value(q) }] });
  function list(limits: Limits): Question[] {
    const questions: Question[] = [];
    for (const mode of modes) {
      if (limits.mode !== "any" && limits.mode !== mode) continue;
      for (let x = limits.x.min; x <= limits.x.max; x++) {
        for (let y = limits.y.min; y <= limits.y.max; y++) questions.push({ mode, x, y });
      }
    }
    return questions;
  }
  return {
    id,
    version: 2,
    answerKind: kind,
    readLimits: (raw) => readLimitsThat<Limits>(
      readLimitFields(raw, { x: coordinates, y: coordinates }, { mode: [...modes, "any"] }),
      (limits) => list(limits).length,
    ),
    ...smallSpace({
      list,
      item: (question) => ({ question, answer: answer(question) }),
      difficulty: (q) => 10 * modes.indexOf(q.mode) + Math.abs(q.x) + Math.abs(q.y),
      width: (q) => text(q).length,
    }),
    face: (q) => q.mode === "axis"
      ? { kind: "equation", tokens: [{ text: text(q) }, { text: "=" }, { blank: "x" }] }
      : expressionFace(text(q)),
    answer,
    steps: (q) => [...form.steps(q), value(q)].map((text) => ({ text, marks: [] })),
    solveAgain(rows) {
      const line = expressionOf(rows);
      if (!line) return null;
      return form.read(line);
    },
  };
}

export const parabolaVertex = parabola(vertexForm);
export const parabolaFeature = parabola(featureForm);
