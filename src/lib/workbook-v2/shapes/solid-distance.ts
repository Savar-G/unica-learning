import { diagramLabel, diagramValues, type LengthDiagram } from "../layout/length-diagram";
import { isRecord } from "../fields";
import { readRadicalExpression } from "./read-radical-expression";
import type { Answer, Ink } from "../contract";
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

export function solidDistanceDiagram(shape: string | undefined, question: unknown): LengthDiagram | null {
  if ((shape !== solidDistance.id && shape !== solidRadicalDistance.id) || !isRecord(question)) return null;
  const { scale: n, mode } = question;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 6) return null;
  const radical = shape === solidRadicalDistance.id;
  return (radical ? exactModes : modes).some(m => m === mode) ? solidDiagram(mode as Mode, n, radical) : null;
}

function solidDiagram(mode: Mode, n: number, radical: boolean): LengthDiagram {
  if (mode === "face") {
    const a = [94, 111] as const, b = [166, 111] as const, c = [166, 15] as const, d = [94, 15] as const;
    return {
      segments: [[a, b], [b, c], [c, d], [d, a], [a, c], [[156, 111], [156, 101]], [[156, 101], [166, 101]]],
      labels: [diagramLabel([87, 128], "AB", 3 * n), diagramLabel([171, 59], "BC", 4 * n),
        diagramLabel([11, 50], "AC", "?"), { at: [51, 115], text: "A" },
        { at: [132, 114], text: "B" }, { at: [128, 0], text: "C" }],
    };
  }
  if (mode === "slant" || mode === "altitude") {
    const a = [45, 99] as const, b = [194, 99] as const, c = [240, 65] as const, d = [91, 65] as const;
    const p = [143, 8] as const, o = [143, 81] as const, m = [119.5, 99] as const;
    return {
      segments: [[a,b], [b,c], [c,d], [d,a], [p,a], [p,b], [p,c], [p,d], [p,o], [p,m], [o,m]],
      labels: [
        diagramLabel([77, 114], "AB", (mode === "altitude" ? 6 : 8) * n),
        diagramLabel([240, 31], "PO", mode === "altitude" ? "?" : (radical ? 5 : 3) * n),
        diagramLabel([38, 26], "PM", mode === "slant" ? "?" : 5 * n),
        ...([["A", 0, 102], ["B", 160, 103], ["P", 120, 0], ["O", 112, 83], ["M", 77, 103]] as const)
          .map(([text, x, y]) => ({ at: [x, y] as const, text })),
      ],
    };
  }
  const a = [66, 100] as const, b = [215, 100] as const, c = [250, 77] as const, d = [101, 77] as const;
  const e = [66, 42] as const, f = [215, 42] as const, g = [250, 19] as const, h = [101, 19] as const;
  return {
    segments: [[a,b], [b,c], [c,d], [d,a], [e,f], [f,g], [g,h], [h,e], [a,e], [b,f], [c,g], [d,h], [a,g]],
    labels: [
      diagramLabel([99, 116], "AB", 3 * n), diagramLabel([248, 87], "BC", 4 * n),
      diagramLabel([-8, 57], "AE", mode === "height" ? "?" : (radical ? 5 : 12) * n),
      diagramLabel([103, 26], "AG", mode === "height" ? 13 * n : "?"),
      ...([["A", 23, 104], ["B", 173, 104], ["C", 217, 64], ["E", 12, 32], ["G", 209, 7]] as const)
        .map(([text, x, y]) => ({ at: [x, y] as const, text })),
    ],
  };
}

export function solidAnswerFromDiagram(ink: readonly Ink[], kind: "whole-number" | "simplest-radical"): Answer | null {
  const values = diagramValues(ink);
  const n = (edge: string) => /^[1-9]\d*$/.test(values.get(edge) ?? "") ? Number(values.get(edge)) : NaN;
  const ab = n("AB"), bc = n("BC"), ae = n("AE"), ag = n("AG"), po = n("PO"), pm = n("PM");
  const squared = values.get("AC") === "?" ? ab ** 2 + bc ** 2
    : values.get("AG") === "?" ? ab ** 2 + bc ** 2 + ae ** 2
    : values.get("AE") === "?" ? ag ** 2 - ab ** 2 - bc ** 2
    : values.get("PM") === "?" ? (ab / 2) ** 2 + po ** 2
    : values.get("PO") === "?" ? pm ** 2 - (ab / 2) ** 2
    : NaN;
  if (!Number.isSafeInteger(squared) || squared <= 0) return null;
  if (kind === "whole-number") return Number.isInteger(Math.sqrt(squared)) ? key(Math.sqrt(squared)) : null;
  const value = readRadicalExpression("sqrt(" + squared + ")");
  return value === null ? null : { parts: [{ name: "answer", kind, value }] };
}

const exactModes = ["space", "slant"] as const;
type ExactMode = (typeof exactModes)[number];
type ExactQuestion = { mode: ExactMode; scale: number };
type ExactLimits = { mode: ExactMode | "any"; scale: Range };

function exactSolidQuestions({ mode, scale }: ExactLimits): ExactQuestion[] {
  return exactModes.filter(m => mode === "any" || mode === m).flatMap(m =>
    Array.from({ length: scale.max - scale.min + 1 }, (_, i) => ({ mode: m, scale: scale.min + i })));
}

function exactSolidData({ mode, scale }: ExactQuestion) {
  const dimensions = mode === "space" ? [3 * scale, 4 * scale, 5 * scale] : [4 * scale, 5 * scale];
  const text = mode === "space" ? "Cuboid " + dimensions.join(" by ") + "; diagonal"
    : "Right sq. pyr., s=" + 8 * scale + " h=" + 5 * scale + ": slant ht";
  const coefficient = scale === 1 ? "" : scale;
  return {
    text, dimensions,
    answer: { parts: [{ name: "answer", kind: "simplest-radical" as const,
      value: mode === "space" ? 5 * scale + "sqrt(2)" : coefficient + "sqrt(41)" }] },
  };
}

export const solidRadicalDistance: Shape<ExactLimits, ExactQuestion> = {
  id: "geometry.solid-radical-distance", version: 1, answerKind: "simplest-radical",
  readLimits: raw => readLimitsThat<ExactLimits>(
    readLimitFields(raw, { scale: full.scale }, { mode: [...exactModes, "any"] }), l => exactSolidQuestions(l).length),
  ...smallSpace({
    list: exactSolidQuestions,
    item: question => ({ question, answer: exactSolidData(question).answer }),
    difficulty: q => (q.mode === "space" ? 0 : 10) + q.scale,
    width: q => exactSolidData(q).text.length,
  }),
  face: q => expressionFace(exactSolidData(q).text),
  answer: q => exactSolidData(q).answer,
  steps(q) {
    const { dimensions, answer } = exactSolidData(q);
    const lines = q.mode === "slant" ? [8 * q.scale + " ÷ 2 = " + dimensions[0]] : [];
    const squared = dimensions.reduce((sum, n) => sum + n * n, 0);
    return [...lines, dimensions.map(square).join(" + ") + " = " + squared, answer.parts[0].value].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const prompt = expressionOf(rows);
    if (!prompt) return null;
    const cuboid = /^Cuboid ([1-9]\d*) by ([1-9]\d*) by ([1-9]\d*); diagonal$/.exec(prompt);
    const pyramid = /^Right sq\. pyr\., s=([1-9]\d*) h=([1-9]\d*): slant ht$/.exec(prompt);
    if (!cuboid && !pyramid) return null;
    const [a, b, c] = (cuboid ?? pyramid)!.slice(1).map(Number);
    const scale = a / (cuboid ? 3 : 8);
    if (!Number.isInteger(scale) || scale < 1 || scale > 6 ||
        (cuboid ? b !== 4 * scale || c !== 5 * scale : b !== 5 * scale)) return null;
    const squared = cuboid ? a * a + b * b + c * c : (a / 2) ** 2 + b * b;
    const value = readRadicalExpression("sqrt(" + squared + ")");
    return value === null ? null : {
      question: { mode: cuboid ? "space" : "slant", scale },
      answer: { parts: [{ name: "answer", kind: "simplest-radical", value }] },
    };
  },
};
