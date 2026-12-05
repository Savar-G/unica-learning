import type { Answer, AnswerKind } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { mode?: string; size: Range }
interface Question { mode: string; size: number }

const bounds = { min: 1, max: 8 };
const signed = (n: number) => n === 0 ? "" : n > 0 ? `+${n}` : String(n);
const rational = (twice: number) => twice % 2 === 0 ? String(twice / 2) : `${twice}/2`;
function polynomial(twiceSlope: number, intercept: number) {
  const coefficient = rational(twiceSlope);
  if (coefficient === "0") return String(intercept);
  const term = coefficient === "1" ? "x" : coefficient === "-1" ? "-x" : coefficient + "x";
  return term + signed(intercept);
}

function alongPoints(n: number) {
  const numerator = (2 * n - 1) * (n % 2 === 0 ? -1 : 1);
  const b = 2 - n % 4;
  return { numerator, b, y1: b + numerator, y2: b + 3 * numerator };
}

function model(q: Question) {
  const n = q.size;
  if (q.mode === "vertical") {
    return {
      prompt: `Line (${-n},1),(${-n},4); x`,
      value: String(-n),
      steps: [`(${-n}) + 0 = ${-n}`],
    };
  }
  if (q.mode === "parallel") {
    return {
      prompt: `Parallel to y=${polynomial(-2 * n, 1)} at (1,2); y`,
      value: polynomial(-2 * n, n + 2),
      steps: [`(${-n}) × 1 = ${-n}`, `2 - (${-n}) × 1 = ${n + 2}`],
    };
  }
  const { numerator, b, y1, y2 } = alongPoints(n);
  return {
    prompt: `Line (2,${y1}),(6,${y2}); y`,
    value: polynomial(numerator, b),
    steps: [
      `((${y2}) - (${y1})) ÷ 4 = ${rational(numerator)}`,
      `(${y1}) - (${rational(numerator)}) × 2 = ${b}`,
    ],
  };
}

function readPolynomial(twiceSlope: number, intercept: number): string {
  if (twiceSlope === 0) return String(intercept);
  const slope = twiceSlope / 2;
  const term = slope === 1 ? "x" : slope === -1 ? "-x" :
    Number.isInteger(slope) ? `${slope}x` : `${twiceSlope}/2x`;
  return term + (intercept === 0 ? "" : intercept < 0 ? String(intercept) : `+${intercept}`);
}

function readLine(prompt: string): { question: Question; value: string } | null {
  const points = /^Line \((2),(0|-?[1-9]\d*)\),\((6),(0|-?[1-9]\d*)\); y$/.exec(prompt);
  if (points) {
    const [x1, y1, x2, y2] = points.slice(1).map(Number);
    const twiceSlope = (2 * (y2 - y1)) / (x2 - x1);
    const size = (Math.abs(twiceSlope) + 1) / 2;
    const offset = y2 - twiceSlope * x2 / 2;
    if (twiceSlope !== (2 * size - 1) * (size % 2 === 0 ? -1 : 1) || offset !== 2 - size % 4) return null;
    return { question: { mode: "fractional", size }, value: readPolynomial(twiceSlope, offset) };
  }
  const parallel = /^Parallel to y=(-(?:[2-9]\d*)?)x\+1 at \((1),(2)\); y$/.exec(prompt);
  if (parallel) {
    const coefficient = parallel[1] === "-" ? -1 : Number(parallel[1]);
    const offset = Number(parallel[3]) - coefficient * Number(parallel[2]);
    return { question: { mode: "parallel", size: -coefficient }, value: readPolynomial(2 * coefficient, offset) };
  }
  const vertical = /^Line \((-[1-9]\d*),1\),\((-[1-9]\d*),4\); x$/.exec(prompt);
  return vertical && vertical[1] === vertical[2]
    ? { question: { mode: "vertical", size: -Number(vertical[1]) }, value: vertical[1] }
    : null;
}

function makeShape(id: string, modes: readonly string[], answerKind: AnswerKind, sizeBounds = bounds): Shape<Limits, Question> {
  const answer = (q: Question): Answer => ({ parts: [{ name: q.mode === "vertical" ? "x" : "answer", kind: answerKind, value: model(q).value }] });
  const list = ({ mode, size }: Limits) => (mode === undefined || mode === "any" ? modes : [mode]).flatMap((m) =>
    Array.from({ length: size.max - size.min + 1 }, (_, i) => ({ mode: m, size: size.min + i })),
  );
  return {
    id, version: 2, answerKind,
    readLimits: (raw) => readLimitsThat<Limits>(
      readLimitFields(raw, { size: sizeBounds }, modes.length === 1 ? {} : { mode: [...modes, "any"] }),
      (l) => list(l).length,
    ),
    ...smallSpace({
      list,
      item: (question) => ({ question, answer: answer(question) }),
      difficulty: (q) => 10 * modes.indexOf(q.mode) + q.size,
      width: (q) => model(q).prompt.length,
    }),
    answer,
    face: (q) => q.mode === "vertical"
      ? { kind: "equation", tokens: [{ text: model(q).prompt }, { text: "=" }, { blank: "x" }] }
      : expressionFace(model(q).prompt),
    steps(q) {
      const { steps, value } = model(q);
      return [...steps, value].map((text) => ({ text, marks: [] }));
    },
    solveAgain(rows) {
      const prompt = expressionOf(rows);
      if (!prompt) return null;
      const read = readLine(prompt);
      if (!read) return null;
      const { question, value } = read;
      if (!modes.includes(question.mode) || !Number.isInteger(question.size) || question.size < sizeBounds.min || question.size > sizeBounds.max) return null;
      return { question, answer: { parts: [{ name: question.mode === "vertical" ? "x" : "answer", kind: answerKind, value }] } };
    },
  };
}

export const lineModel = makeShape("line.model", ["parallel", "fractional"], "simplified-expression");
export const verticalLine = makeShape("line.vertical", ["vertical"], "signed-number", { min: 1, max: 16 });
