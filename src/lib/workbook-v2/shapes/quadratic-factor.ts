import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = [
  "nonmonic", "square", "mixed-signs", "zero-constant", "move-terms", "expand", "common-factor", "rearrange",
] as const;
const zeroConstantAlternate = "zero-constant-alternate";
const allModes = [...modes, zeroConstantAlternate, "nonmonic-alternate", "expand-alternate"] as const;
type Mode = (typeof allModes)[number];
interface Limits { mode: Mode | "any"; size: Range }
interface Question { mode: Mode; size: number }
type Linear = readonly [coefficient: number, constant: number];
interface Equation {
  prompt: string;
  first: Linear;
  second: Linear;
  common: number;
}

const bounds = { min: 1, max: 8 };
const signed = (n: number) => n < 0 ? String(n) : `+${n}`;
const factor = ([k, c]: Linear) => c === 0 ? "x" : `(${k === 1 ? "" : k}x${signed(c)})`;
const linear = (b: number) => b === 0 ? "" : b === 1 ? "+x" : b === -1 ? "-x" : signed(b) + "x";
const polynomial = (a: number, b: number, c: number) => `${a === 1 ? "" : a}x^2${linear(b)}${c === 0 ? "" : signed(c)}`;

function equation({ mode, size: n }: Question): Equation {
  switch (mode) {
    case "nonmonic":
      return { prompt: `2x^2${linear(1 - 2 * n)}-${2 * n + 1}=0`, first: [1, 1], second: [2, -2 * n - 1], common: 1 };
    case "nonmonic-alternate":
      return { prompt: `2x^2${linear(2 * n + 3)}+${3 * n}=0`, first: [1, n], second: [2, 3], common: 1 };
    case "square":
      return { prompt: `x^2+${2 * n}x+${n * n}=0`, first: [1, n], second: [1, n], common: 1 };
    case "mixed-signs":
      return { prompt: `x^2+x-${n * (n + 1)}=0`, first: [1, n + 1], second: [1, -n], common: 1 };
    case "zero-constant":
      return { prompt: `x^2${linear(-n)}=0`, first: [1, 0], second: [1, -n], common: 1 };
    case zeroConstantAlternate:
      return { prompt: `2x^2${linear(1 - 2 * n)}=0`, first: [1, 0], second: [2, 1 - 2 * n], common: 1 };
    case "move-terms":
      return { prompt: `x^2=2x+${n * (n + 2)}`, first: [1, n], second: [1, -n - 2], common: 1 };
    case "expand":
      return { prompt: `(x+${n + 1})(x-1)=${2 * (n + 4)}`, first: [1, n + 3], second: [1, -3], common: 1 };
    case "expand-alternate":
      { const d = n - 1; return { prompt: `(x+${n + 2})(x-${d + 1})=${n + d + 4}`, first: [1, n + 3], second: [1, -d - 2], common: 1 }; }
    case "common-factor":
      return { prompt: `3x^2-${9 * n}x+${6 * n * n}=0`, first: [1, -n], second: [1, -2 * n], common: 3 };
    case "rearrange":
      return { prompt: `(x-${n})^2=2x${signed(3 - 2 * n)}`, first: [1, 1 - n], second: [1, -n - 3], common: 1 };
  }
}

const faceText = (q: Question) => `${equation(q).prompt}, x`;
const half = (twice: number) => twice % 2 === 0 ? String(twice / 2) : `${twice}/2`;
const key = (twiceRoots: readonly number[]): Answer => ({
  parts: [{ name: "answer", kind: "quadratic-solutions", value: twiceRoots.map(half).join(", ") }],
});
function answer(q: Question) {
  const { first, second } = equation(q);
  const twice = ([coefficient, constant]: Linear) => -2 * constant / coefficient;
  return key([...new Set([twice(first), twice(second)])].sort((a, b) => a - b));
}
function list({ mode, size }: Limits): Question[] {
  return (mode === "any" ? modes : [mode]).flatMap((one) =>
    Array.from({ length: size.max - size.min + 1 }, (_, i) => ({ mode: one, size: size.min + i })),
  );
}

const readers: Record<Mode, { pattern: RegExp; size(values: number[]): number }> = {
  nonmonic: {
    pattern: /^2x\^2-([1-9]\d*)?x-([1-9]\d*)=0$/,
    size: ([linear, constant]) => constant === linear + 2 ? (linear + 1) / 2 : NaN,
  },
  "nonmonic-alternate": {
    pattern: /^2x\^2\+([1-9]\d*)x\+([1-9]\d*)=0$/,
    size: ([linear, constant]) => constant * 2 === (linear - 3) * 3 ? constant / 3 : NaN,
  },
  "expand-alternate": {
    pattern: /^\(x\+([1-9]\d*)\)\(x-([1-9]\d*)\)=([1-9]\d*)$/,
    size: ([left, right, total]) => left === right + 2 && total === left + right + 1 ? right : NaN,
  },
  square: {
    pattern: /^x\^2\+([1-9]\d*)x\+([1-9]\d*)=0$/,
    size: ([linear, constant]) => linear * linear === 4 * constant ? linear / 2 : NaN,
  },
  "mixed-signs": {
    pattern: /^x\^2\+x-([1-9]\d*)=0$/,
    size: ([constant]) => (Math.sqrt(1 + 4 * constant) - 1) / 2,
  },
  "zero-constant": {
    pattern: /^x\^2-([1-9]\d*)?x=0$/,
    size: ([linear]) => linear,
  },
  [zeroConstantAlternate]: {
    pattern: /^2x\^2-([1-9]\d*)?x=0$/,
    size: ([linear]) => (linear + 1) / 2,
  },
  "move-terms": {
    pattern: /^x\^2=2x\+([1-9]\d*)$/,
    size: ([constant]) => Math.sqrt(constant + 1) - 1,
  },
  expand: {
    pattern: /^\(x\+([1-9]\d*)\)\(x-1\)=([1-9]\d*)$/,
    size: ([inside, right]) => right === 2 * (inside + 3) ? inside - 1 : NaN,
  },
  "common-factor": {
    pattern: /^3x\^2-([1-9]\d*)x\+([1-9]\d*)=0$/,
    size: ([linear, constant]) => 2 * linear * linear === 27 * constant ? linear / 9 : NaN,
  },
  rearrange: {
    pattern: /^\(x-([1-9]\d*)\)\^2=2x([+-][1-9]\d*)$/,
    size: ([shift, constant]) => constant === 3 - 2 * shift ? shift : NaN,
  },
};

function readQuestion(equation: string): Question | null {
  for (const mode of allModes) {
    const { pattern, size } = readers[mode];
    const match = pattern.exec(equation);
    if (!match) continue;
    const n = size(match.slice(1).map(value => Number(value ?? 1)));
    return Number.isInteger(n) && n >= bounds.min && n <= bounds.max ? { mode, size: n } : null;
  }
  return null;
}

export const quadraticFactor: Shape<Limits, Question> = {
  id: "quadratic.factor",
  version: 2,
  answerKind: "quadratic-solutions",
  readLimits: (raw) =>
    readLimitsThat<Limits>(readLimitFields(raw, { size: bounds }, { mode: [...allModes, "any"] }), (l) => list(l).length),
  ...smallSpace({
    list,
    item: (question) => ({ question, answer: answer(question) }),
    difficulty: (q) => 10 * allModes.indexOf(q.mode) + q.size,
    width: (q) => faceText(q).length,
  }),
  answer,
  face: (q) => expressionFace(faceText(q)),
  steps(q) {
    const { first, second, common } = equation(q);
    const [p, k] = first, [r, c] = second;
    const expanded = polynomial(common * p * r, common * (p * c + k * r), common * k * c);
    const factored = (common === 1 ? "" : String(common)) + factor(first) + factor(second);
    return [
      { text: `${expanded} = ${factored}`, marks: [] },
      { text: answer(q).parts[0].value, marks: [] },
    ];
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text?.endsWith(", x")) return null;
    const equation = text.slice(0, -3);
    const question = readQuestion(equation);
    if (!question) return null;
    const [left, right] = equation.split("=");
    const explicit = `(${left})-(${right})`
      .replace(/(\(x-\d+\))\^2/g, "$1×$1")
      .replaceAll("x^2", "(x×x)")
      .replace(/([0-9)])(?=[x(])/g, "$1×");
    const at = (x: number) => valueOf(explicit.replaceAll("x", `(${x})`));
    const zero = at(0), one = at(1), minus = at(-1);
    if (!zero || !one || !minus || [zero, one, minus].some((v) => v.bottom !== BigInt(1))) return null;
    const limit = 4 * bounds.max;
    const c = Number(zero.top);
    const b = Number(one.top - minus.top) / 2;
    const a = Number(one.top + minus.top) / 2 - c;
    const twiceRoots = Array.from({ length: 2 * limit + 1 }, (_, i) => i - limit)
      .filter((x) => a * x * x + 2 * b * x + 4 * c === 0);
    const repeatedRoot = twiceRoots.length === 1 && a * twiceRoots[0] + b === 0;
    if (twiceRoots.length !== 2 && !repeatedRoot) return null;
    const value = twiceRoots.map((twiceRoot) => {
      const root = twiceRoot / 2;
      return Number.isInteger(root) ? String(root) : `${twiceRoot}/2`;
    }).join(", ");
    return { question, answer: { parts: [{ name: "answer", kind: "quadratic-solutions", value }] } };
  },
};
