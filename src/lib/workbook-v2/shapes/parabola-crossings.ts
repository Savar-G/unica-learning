import { answerLine, notationToken, tokenText, wordToken, type Notation, type Answer, type FieldsFace } from "../contract";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["greater", "horizontal", "two-curves"] as const;
type Mode = typeof modes[number];
type Limits = { mode: Mode | "any"; shift: Range };
type Question = { mode: Mode; shift: number };
const shifts = { min: -3, max: 3 };
const labels = ["Smaller x-coordinate", "Greater x-coordinate"];

const x: Notation = { kind: "var", name: "x" };
const y: Notation = { kind: "var", name: "y" };
const equals: Notation = { kind: "sign", sign: "=" };
const minus: Notation = { kind: "sign", sign: "−" };
const number = (n: number): Notation => ({ kind: "num", text: String(n) });
const square = (base: Notation): Notation => ({ kind: "power", base, exponent: number(2) });
const constantNodes = (n: number): Notation[] => n === 0 ? [] : [
  { kind: "sign", sign: n < 0 ? "−" : "+" }, number(Math.abs(n)),
];

function prompt({ mode, shift }: Question) {
  let left: Notation[], right: Notation[];
  if (mode === "horizontal") {
    const shifted: Notation = { kind: "group", body: { kind: "row", items: [x, minus, number(1)] } };
    left = [square(shifted), ...constantNodes(shift)];
    right = [number(4 + shift)];
  } else {
    left = [square(x), ...constantNodes(mode === "greater" ? shift - 2 : shift)];
    right = [...(mode === "greater" ? [x] : [minus, square(x), { kind: "sign", sign: "+" } as const, number(2), x]),
      ...constantNodes(4 + shift)];
  }
  const equation = (side: Notation[]) => notationToken({ kind: "row", items: [y, equals, ...side] });
  return [equation(left), wordToken(","), equation(right)];
}

function key(mode: Mode, points: readonly (readonly [number, number])[]): Answer {
  return { parts: (mode === "greater" ? points.slice(-1) : points).map(([x, y], i) => ({
    kind: "ordered-coordinates", name: `blank-${i + 1}`, value: `(${x}, ${y})`,
  })) };
}

function answer({ mode, shift }: Question) {
  const points = mode === "greater" ? [[-2, 2 + shift], [3, 7 + shift]] as const :
    mode === "horizontal" ? [[-1, 4 + shift], [3, 4 + shift]] as const :
    [[-1, 1 + shift], [2, 4 + shift]] as const;
  return key(mode, points);
}

const face = (question: Question): FieldsFace => {
  const mathPrompt = prompt(question);
  return {
  kind: "fields", prompt: mathPrompt.map(tokenText).join(" "), mathPrompt,
  rows: (question.mode === "greater" ? labels.slice(1) : labels)
    .map((label, i) => ({ label, blank: `blank-${i + 1}` })),
  };
};
const list = ({ mode, shift }: Limits): Question[] => modes.filter(form => mode === "any" || form === mode)
  .flatMap(form => Array.from({ length: shift.max - shift.min + 1 }, (_, i) => ({ mode: form, shift: shift.min + i })));

function readPrompt(text: string) {
  text = text.replaceAll(" ", "").replaceAll("−", "-");
  const horizontal = /^y=\(x-1\)\^2([+-]\d+)?,y=(\d+)$/.exec(text);
  if (horizontal) {
    const [, shiftText = "0", height] = horizontal;
    const shift = Number(shiftText);
    if (Number(height) !== shift + 4) return null;
    return { mode: "horizontal" as const, shift, left: (x: number) => (x - 1) ** 2 + shift, right: () => Number(height) };
  }
  const pair = /^y=x\^2([+-]\d+)?,y=(-x\^2\+2x|x)([+-]\d+)$/.exec(text);
  if (!pair) return null;
  const [, offsetText = "0", second, interceptText] = pair;
  const offset = Number(offsetText), intercept = Number(interceptText);
  const mode = second === "x" ? "greater" as const : "two-curves" as const;
  const shift = mode === "greater" ? offset + 2 : offset;
  if (intercept !== shift + 4) return null;
  return { mode, shift, left: (x: number) => x ** 2 + offset,
    right: (x: number) => (mode === "greater" ? x : -(x ** 2) + 2 * x) + intercept };
}

export const parabolaCrossings: Shape<Limits, Question> = {
  id: "parabola.crossings",
  version: 1,
  answerKind: "ordered-coordinates",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { shift: shifts }, { mode: [...modes, "any"] }), limits => list(limits).length),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }),
    form: q => q.mode, difficulty: q => modes.indexOf(q.mode) + 1,
    width: q => 100 * Math.max(...answer(q).parts.map(part => part.value.length)) + face(q).prompt.length,
  }),
  face,
  answer,
  steps(q) {
    const reduced = q.mode === "greater" ? "(x+2)(x-3)=0" :
      q.mode === "horizontal" ? "(x-1)^2=4" : "(x+1)(x-2)=0";
    return [
      { text: reduced, marks: [] },
      { text: answerLine(answer(q)), marks: [] },
    ];
  },
  solveAgain([text, ...rows]) {
    if (!text) return null;
    const read = readPrompt(text);
    if (!read || read.shift < shifts.min || read.shift > shifts.max) return null;
    const { mode, shift, left, right } = read;
    const question = { mode, shift };
    const expected = mode === "greater" ? labels.slice(1) : labels;
    if (face(question).prompt !== text || rows.length !== expected.length || rows.some((row, i) => row !== expected[i] + "□")) return null;
    const xs = Array.from({ length: 21 }, (_, i) => i - 10).filter(x => left(x) === right(x));
    if (xs.length !== 2) return null;
    return { question, answer: key(mode, xs.map(x => [x, left(x)] as const)) };
  },
};
