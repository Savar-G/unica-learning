import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["vertex", "y-intercept"] as const;
type Mode = (typeof modes)[number];
interface Limits { mode: Mode | "any"; shift: Range; offset: Range }
interface Question { mode: Mode; shift: number; offset: number }

const magnitudes = { min: 1, max: 14 };
const pair = (x: number, y: number): Answer =>
  ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] });

function list(limits: Limits): Question[] {
  const questions: Question[] = [];
  for (const target of modes) {
    if (limits.mode !== "any" && limits.mode !== target) continue;
    for (let shift = limits.shift.min; shift <= limits.shift.max; shift++) {
      for (let offset = limits.offset.min; offset <= limits.offset.max; offset++) {
        questions.push({ mode: target, shift, offset });
      }
    }
  }
  return questions;
}

const prompt = ({ mode, shift, offset }: Question) => mode === "vertex"
  ? `Vertex of y=(x-${shift})^2+${offset}`
  : `y-intercept of y=(x+${shift})^2-${offset}`;

const answer = ({ mode, shift, offset }: Question): Answer => mode === "vertex"
  ? pair(shift, offset)
  : pair(0, shift ** 2 - offset);

export const parabolaVertexFormValues: Shape<Limits, Question> = {
  id: "parabola.vertex-form-values",
  version: 1,
  answerKind: "solution-pair",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { shift: magnitudes, offset: magnitudes }, { mode: [...modes, "any"] }),
    limits => list(limits).length,
  ),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ mode, shift, offset }) => (mode === "vertex" ? 0 : 2 * magnitudes.max) + shift + offset,
    width: question => prompt(question).length,
  }),
  face: question => expressionFace(prompt(question)),
  answer,
  steps({ mode, shift, offset }) {
    const ordinate = mode === "vertex" ? offset : shift ** 2 - offset;
    const lines = mode === "vertex"
      ? [`0 - (-${shift}) = ${shift}`, `(${shift} - ${shift}) × (${shift} - ${shift}) + ${offset} = ${ordinate}`, `(${shift}, ${ordinate})`]
      : ["0 = 0", `(0 + ${shift}) × (0 + ${shift}) - ${offset} = ${ordinate}`, `(0, ${ordinate})`];
    return lines.map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const match = /^(Vertex|y-intercept) of y=\(x([+-])([1-9]\d?)\)\^2([+-])([1-9]\d?)$/.exec(expressionOf(rows) ?? "");
    if (!match) return null;
    const [, target, innerSign, printedShift, outerSign, printedOffset] = match;
    const shift = Number(printedShift), offset = Number(printedOffset);
    if (!within(shift, magnitudes) || !within(offset, magnitudes)) return null;
    const mode = target === "Vertex" ? "vertex" : "y-intercept";
    if (mode === "vertex" ? innerSign !== "-" || outerSign !== "+" : innerSign !== "+" || outerSign !== "-") return null;
    // For the vertex, make the printed binomial zero. For the intercept, set x to zero.
    const inner = Number(innerSign + printedShift);
    const x = mode === "vertex" ? -inner : 0;
    const y = (x + inner) ** 2 + Number(outerSign + printedOffset);
    return { question: { mode, shift, offset }, answer: pair(x, y) };
  },
};
