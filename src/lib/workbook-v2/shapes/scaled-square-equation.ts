import type { Answer } from "../contract";
import { quadraticSurdAnswer } from "../quadratic-surd-answer";
import { readLevel9Quadratic } from "../level-9-roots";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["multiple", "isolate", "fractions"] as const;
type Mode = typeof modes[number];
type Limits = { mode: Mode | "any"; size: Range };
type Question = { mode: Mode; size: number };
const sizes = { min: 1, max: 7 };
const odd = [3, 5, 7, 11, 13, 17, 19];

function prompt({ mode, size }: Question) {
  const q = odd[size - 1];
  if (mode === "multiple") return `2x^2=${q}, x`;
  if (mode === "isolate") return `2(x-${size})^2+${size}=${q + size}, x`;
  return `x^2+(${q}/2)x=${size % 2 ? `${size}/2` : size / 2}, x`;
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "finished-quadratic-root-set", value }] });
function radicalPair(mode: Mode, n: number, q: number) {
  if (mode === "multiple") return `±sqrt(${2 * q})/2`;
  if (mode === "isolate") return `(${2 * n}±sqrt(${2 * q}))/2`;
  return `(-${q}±sqrt(${q ** 2 + 8 * n}))/4`;
}

const valueOf = ({ mode, size }: Question) => quadraticSurdAnswer(radicalPair(mode, size, odd[size - 1]))!.value;
const answer = (q: Question) => key(valueOf(q));

const all = ({ mode, size }: Limits) => modes.filter(form => mode === "any" || form === mode)
  .flatMap(form => Array.from({ length: size.max - size.min + 1 }, (_, index) => ({ mode: form, size: size.min + index })));

export const scaledSquareEquation: Shape<Limits, Question> = {
  id: "quadratic.scaled-square",
  version: 2,
  answerKind: "finished-quadratic-root-set",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { size: sizes }, { mode: [...modes, "any"] }), limits => all(limits).length),
  ...smallSpace({
    list: all, item: q => ({ question: q, answer: answer(q) }), form: q => `${q.mode}/${valueOf(q).length}`,
    width: q => 100 * valueOf(q).length + prompt(q).length,
    difficulty: q => 20 * modes.indexOf(q.mode) + q.size,
  }),
  face: q => expressionFace(prompt(q)),
  answer,
  steps(q) {
    const { mode, size } = q;
    const b = odd[size - 1];
    const work = mode === "multiple" ? `x^2 = ${b}/2` : mode === "isolate" ? `(x-${size})^2 = ${b}/2` :
      `(x+${b}/4)^2 = ${b ** 2 + 8 * size}/16`;
    return [work, valueOf(q)].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    if (!printed) return null;
    const isolated = /^(?:2x\^2=([1-9]\d?)|2\(x-([1-7])\)\^2\+\2=([1-9]\d?)), x$/.exec(printed);
    if (isolated) {
      const shift = Number(isolated[2] ?? 0);
      const remainder = isolated[1] ? Number(isolated[1]) : Number(isolated[3]) - shift;
      const size = odd.indexOf(remainder) + 1;
      if (!size || (shift && shift !== size)) return null;
      const raw = `${shift || ""}±sqrt(${remainder}/2)`;
      const read = readLevel9Quadratic(raw);
      const mode = shift ? "isolate" : "multiple";
      const written = mode === "isolate" ? `(${shift * 2}±√${remainder * 2})/2` : `±√${remainder * 2}/2`;
      const compact = quadraticSurdAnswer(written);
      return read && compact && readLevel9Quadratic(compact.value)?.value === read.value
        ? { question: { mode, size }, answer: key(compact.value) } : null;
    }
    const fraction = /^x\^2\+\(([1-9]\d?)\/2\)x=([1-7])(\/2)?, x$/.exec(printed);
    if (!fraction) return null;
    const b = Number(fraction[1]), size = Number(fraction[2]) * (fraction[3] ? 1 : 2);
    if (odd[size - 1] !== b) return null;
    const read = quadraticSurdAnswer(`(-${b}±√${b * b + 8 * size})/4`);
    return read ? { question: { mode: "fractions", size }, answer: key(read.value) } : null;
  },
};
