import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["face", "space", "slant", "altitude", "height"] as const;
type Mode = (typeof modes)[number];
interface Limits {
  mode: Mode | "any";
  scale: Range;
}
interface Question {
  mode: Mode;
  scale: number;
}
function data({ mode, scale: n }: Question) {
  const a = 3 * n,
    b = 4 * n,
    c = 5 * n,
    t = 12 * n,
    d = 13 * n;
  switch (mode) {
    case "face":
      return { text: `Cuboid face ${b} by ${a}; diagonal`, squares: [b, a], subtract: [], root: c };
    case "space":
      return { text: `Cuboid ${a} by ${b} by ${t}; diagonal`, squares: [a, b, t], subtract: [], root: d };
    case "slant":
      return {
        text: `Right sq. pyr., s=${2 * b} h=${a}: slant ht`,
        squares: [b, a],
        subtract: [],
        root: c,
      };
    case "altitude":
      return { text: `Right sq. pyr., s=${2 * a} slant ht=${c}: h`, squares: [c], subtract: [a], root: b };
    case "height":
      return { text: `Cuboid: base ${a} by ${b}, diag ${d}; ht`, squares: [d], subtract: [a, b], root: t };
  }
}
function list({ mode, scale }: Limits): Question[] {
  return modes
    .filter((m) => mode === "any" || m === mode)
    .flatMap((m) =>
      Array.from({ length: scale.max - scale.min + 1 }, (_, i) => ({ mode: m, scale: scale.min + i })),
    );
}
const key = (root: number): Answer => ({
  parts: [{ name: "answer", kind: "whole-number", value: String(root) }],
});
const full: Limits = { mode: "any", scale: { min: 1, max: 6 } };
const answer = (q: Question) => key(data(q).root);
const square = (x: number) => `${x} × ${x}`;
export const solidDistance: Shape<Limits, Question> = {
  id: "geometry.solid-distance",
  version: 1,
  answerKind: "whole-number",
  readLimits: (raw) =>
    readLimitsThat<Limits>(
      readLimitFields(raw, { scale: full.scale }, { mode: [...modes, "any"] }),
      (l) => list(l).length,
    ),
  ...smallSpace({
    list,
    item: (question) => ({ question, answer: answer(question) }),
    difficulty: (q) => 10 * modes.indexOf(q.mode) + q.scale,
    width: (q) => data(q).text.length,
  }),
  answer,
  face: (q) => expressionFace(data(q).text),
  steps(q) {
    const { root, squares, subtract } = data(q);
    const sum = squares.map(square).join(" + ") + subtract.map((x) => " - " + square(x)).join("");
    const half = q.mode === "slant" ? 4 * q.scale : q.mode === "altitude" ? 3 * q.scale : 0;
    const lines = half ? [`${2 * half} ÷ 2 = ${half}`] : [];
    return [...lines, `${sum} = ${root * root}`, `${root} × ${root} = ${root * root}`, String(root)].map(
      (text) => ({ text, marks: [] }),
    );
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text) return null;
    const descriptions: [Mode, RegExp, number[]][] = [
      ["face", /^Cuboid face ([1-9]\d?) by ([1-9]\d?); diagonal$/, [4, 3]],
      ["space", /^Cuboid ([1-9]\d?) by ([1-9]\d?) by ([1-9]\d?); diagonal$/, [3, 4, 12]],
      ["slant", /^Right sq\. pyr\., s=([1-9]\d?) h=([1-9]\d?): slant ht$/, [8, 3]],
      ["altitude", /^Right sq\. pyr\., s=([1-9]\d?) slant ht=([1-9]\d?): h$/, [6, 5]],
      ["height", /^Cuboid: base ([1-9]\d?) by ([1-9]\d?), diag ([1-9]\d?); ht$/, [3, 4, 13]],
    ];
    const description = descriptions.find(([, pattern]) => pattern.test(text));
    if (!description) return null;
    const [mode, pattern, units] = description;
    const dimensions = pattern.exec(text)!.slice(1).map(Number);
    const scale = dimensions[0] / units[0];
    if (
      !Number.isInteger(scale) ||
      scale < 1 ||
      scale > 6 ||
      dimensions.some((v, i) => v !== scale * units[i])
    )
      return null;
    const question = { mode, scale };
    const [x, y, z] = dimensions;
    let squareLength: number;
    switch (question.mode) {
      case "face":
        squareLength = x * x + y * y;
        break;
      case "space":
        squareLength = x * x + y * y + z * z;
        break;
      case "slant":
        squareLength = (x / 2) ** 2 + y * y;
        break;
      case "altitude":
        squareLength = y * y - (x / 2) ** 2;
        break;
      case "height":
        squareLength = z * z - x * x - y * y;
        break;
    }
    const length = Math.sqrt(squareLength);
    return Number.isInteger(length)
      ? { question, answer: { parts: [{ name: "answer", kind: "whole-number", value: String(length) }] } }
      : null;
  },
};
