import { answerLine, type Answer, type FieldsFace } from "../contract";
import { readLevel9Line } from "../level-9-linear";
import { fraction, simplestText, type Fraction } from "./fraction";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Limits = { rise: Range; run: Range; intercept: Range };
type Question = { rise: number; run: number; intercept: number };
const bounds = { rise: { min: -3, max: 3 }, run: { min: 1, max: 2 }, intercept: { min: -2, max: 2 } };
const labels = { equation: ["Equation"], features: ["Slope", "y-intercept"] } as const;
const prompts = { equation: "Write the equation of the line.", features: "Read the line shown." } as const;
type Mode = keyof typeof labels;
const slopeText = ({ top, bottom }: Fraction) => (top < 0 ? "-" : "") + simplestText({ top: Math.abs(top), bottom });
const pointText = ([x, y]: readonly [number, number]) => `(${x}, ${y})`;

function holds({ rise, run, intercept }: Question): boolean {
  return rise !== 0 && (run === 1 || rise % 2 !== 0) && Math.abs(intercept) <= 2 && Math.abs(rise) <= 3;
}

function list({ rise, run, intercept }: Limits): Question[] {
  const questions: Question[] = [];
  for (let dx = run.min; dx <= run.max; dx++) {
    for (let dy = rise.min; dy <= rise.max; dy++) {
      for (let b = intercept.min; b <= intercept.max; b++) {
        const question = { rise: dy, run: dx, intercept: b };
        if (holds(question)) questions.push(question);
      }
    }
  }
  return questions;
}

function answer(mode: Mode, { rise, run, intercept }: Question): Answer {
  const slope = fraction(rise, run);
  if (mode === "features") return { parts: [
    { name: "blank-1", kind: "fraction", value: slopeText(slope) },
    { name: "blank-2", kind: "fraction", value: String(intercept) },
  ] };
  const m = slope.bottom > 1 ? `${slope.top}/${slope.bottom}` : slope.top === 1 ? "" : slope.top === -1 ? "-" : String(slope.top);
  const b = intercept > 0 ? `+${intercept}` : intercept < 0 ? String(intercept) : "";
  return { parts: [{ name: "blank-1", kind: "line-equation", value: `y=${m}x${b}` }] };
}

function fromGraph(id: string, mode: Mode): Shape<Limits, Question> {
  const face = ({ rise, run, intercept }: Question): FieldsFace => ({
    kind: "fields", prompt: prompts[mode], lineReading: [[-run, intercept - rise], [run, intercept + rise]],
    rows: labels[mode].map((label, i) => ({ label, blank: `blank-${i + 1}` })),
  });
  return {
    id, version: 1, answerKind: mode === "equation" ? "line-equation" : "fraction",
    readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
    ...smallSpace({
      list, item: question => ({ question, answer: answer(mode, question) }),
      form: q => String(q.run), width: q => answerLine(answer(mode, q)).length,
      difficulty: q => 10 * (q.run - 1) + Math.abs(q.rise) + Math.abs(q.intercept),
    }),
    face,
    answer: q => answer(mode, q),
    steps(q) {
      const [left, right] = face(q).lineReading!;
      const work = `Use the rise and run from ${pointText(left)} to ${pointText(right)}.`;
      return [work, answerLine(answer(mode, q))].map(text => ({ text, marks: [] }));
    },
    solveAgain([prompt, points, ...rows]) {
      if (prompt !== prompts[mode] || rows.length !== labels[mode].length ||
          rows.some((row, i) => row !== labels[mode][i] + "□")) return null;
      const printed = /^\((-?[12]), (-?\d)\) to \((-?[12]), (-?\d)\)$/.exec(points ?? "");
      if (!printed) return null;
      const [x, y, u, v] = printed.slice(1).map(Number);
      const run = u, rise = (v - y) / 2, intercept = (v + y) / 2;
      const q = { run, rise, intercept };
      if (x !== -u || u <= 0 || !Number.isInteger(rise) || !Number.isInteger(intercept) || !holds(q)) return null;
      const dx = u - x, dy = v - y;
      const m = fraction(dy, dx);
      const b = fraction(y * dx - x * dy, dx);
      const key = mode === "features" ? { parts: [
        { kind: "fraction" as const, name: "blank-1", value: slopeText(m) },
        { kind: "fraction" as const, name: "blank-2", value: String(b.top) },
      ] } : null;
      const line = key ? null : readLevel9Line(`${dy}x-${dx}y=${dy * x - dx * y}`);
      return key ? { question: q, answer: key } : line ? {
        question: q, answer: { parts: [{ kind: "line-equation", name: "blank-1", value: line.value }] },
      } : null;
    },
  };
}

export const lineReadEquation = fromGraph("line.read-equation", "equation");
export const lineReadFeatures = fromGraph("line.read-features", "features");
