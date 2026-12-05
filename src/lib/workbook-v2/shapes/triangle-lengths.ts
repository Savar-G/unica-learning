import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readRadicalExpression } from "./read-radical-expression";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Length {
  prompt: string;
  work: readonly string[];
  value: string;
}
interface Form {
  make(scale: number): Length;
  pattern: RegExp;
  scale(values: number[]): number;
  solve(values: number[], scale: number): string | null;
}
interface Limits {
  mode: string;
  scale: Range;
}
interface Question {
  mode: string;
  scale: number;
}

const scales = { min: 1, max: 8 };
const square = (n: number) => `${n} × ${n}`;
const root = (n: number) => `sqrt(${n})`;
const timesRoot = (n: number, base: number) => (n === 1 ? "" : String(n)) + root(base);
const exactRoot = (squareLength: number) => readRadicalExpression(root(squareLength));
function integerLength(squareLength: number): string | null {
  const length = Math.sqrt(squareLength);
  return Number.isSafeInteger(length) && length > 0 ? String(length) : null;
}
const answerOf = (value: string): Answer => ({
  parts: [{ name: "answer", kind: "simplest-radical", value }],
});

const rightTriangleForms = {
  leg: {
    make(n) {
      return {
        prompt: `Hyp. ${13 * n}, leg ${5 * n}; other leg`,
        work: [`${square(13 * n)} - ${square(5 * n)} = ${144 * n * n}`],
        value: String(12 * n),
      };
    },
    pattern: /^Hyp\. ([1-9]\d*), leg ([1-9]\d*); other leg$/,
    scale: ([hyp]) => hyp / 13,
    solve: ([hyp, leg], n) => leg === 5 * n ? integerLength(hyp ** 2 - leg ** 2) : null,
  },
  similar: {
    make(n) {
      const leg = 3 * (n + 1);
      return {
        prompt: `Similar: legs 3,${leg}; hyp. 5, ?`,
        work: [`${leg} ÷ 3 × 5 = ${5 * (n + 1)}`],
        value: String(5 * (n + 1)),
      };
    },
    pattern: /^Similar: legs (3),([1-9]\d*); hyp\. (5), \?$/,
    scale: ([short, long]) => long / short - 1,
    solve: ([short, long, hyp]) => String((long * hyp) / short),
  },
  isosceles: {
    make(n) {
      return {
        prompt: `45-45-90: leg ${n}; hypotenuse`,
        work: [`${square(n)} + ${square(n)} = ${2 * n * n}`],
        value: timesRoot(n, 2),
      };
    },
    pattern: /^45-45-90: leg ([1-9]\d*); hypotenuse$/,
    scale: ([leg]) => leg,
    solve: ([leg]) => exactRoot(leg ** 2 + leg ** 2),
  },
  "joined-45s": {
    make(n) {
      return {
        prompt: `45s: leg ${n}; hyp. as leg; hyp.`,
        work: [`(${square(n)} + ${square(n)}) × 2 = ${4 * n * n}`],
        value: String(2 * n),
      };
    },
    pattern: /^45s: leg ([1-9]\d*); hyp\. as leg; hyp\.$/,
    scale: ([leg]) => leg,
    solve: ([leg]) => integerLength(4 * leg ** 2),
  },
} satisfies Record<string, Form>;

const triangleDistanceForms = {
  perpendicular: {
    make(n) {
      return {
        prompt: `Foot H on AB; PH${5 * n},AH${12 * n}; PA`,
        work: [`${square(5 * n)} + ${square(12 * n)} = ${169 * n * n}`],
        value: String(13 * n),
      };
    },
    pattern: /^Foot H on AB; PH([1-9]\d*),AH([1-9]\d*); PA$/,
    scale: ([height]) => height / 5,
    solve: ([height, base], n) => base === 12 * n ? integerLength(height ** 2 + base ** 2) : null,
  },
  extended: {
    make(n) {
      return {
        prompt: `Foot H past A; PH${4 * n},AH${3 * n}; PA`,
        work: [`${square(4 * n)} + ${square(3 * n)} = ${25 * n * n}`],
        value: String(5 * n),
      };
    },
    pattern: /^Foot H past A; PH([1-9]\d*),AH([1-9]\d*); PA$/,
    scale: ([height]) => height / 4,
    solve: ([height, base], n) => base === 3 * n ? integerLength(height ** 2 + base ** 2) : null,
  },
  "radical-legs": {
    make(n) {
      const a = 5 * n * n;
      const b = 7 * n * n;
      return {
        prompt: `Legs ${root(a)},${root(b)}; hyp.`,
        work: [`${a} + ${b} = ${a + b}`],
        value: timesRoot(2 * n, 3),
      };
    },
    pattern: /^Legs sqrt\(([1-9]\d*)\),sqrt\(([1-9]\d*)\); hyp\.$/,
    scale: ([a]) => Math.sqrt(a / 5),
    solve: ([a, b], n) => b === 7 * n * n ? exactRoot(a + b) : null,
  },
  coordinates: {
    make(n) {
      return {
        prompt: `Dist. (1,2) to (${1 + 3 * n},${2 + 4 * n})`,
        work: [
          `${1 + 3 * n} - 1 = ${3 * n}`,
          `${2 + 4 * n} - 2 = ${4 * n}`,
          `${square(3 * n)} + ${square(4 * n)} = ${25 * n * n}`,
        ],
        value: String(5 * n),
      };
    },
    pattern: /^Dist\. \((1),(2)\) to \(([1-9]\d*),([1-9]\d*)\)$/,
    scale: ([x, , nextX]) => (nextX - x) / 3,
    solve: ([x, y, nextX, nextY], n) =>
      nextY - y === 4 * n ? integerLength((nextX - x) ** 2 + (nextY - y) ** 2) : null,
  },
  "fractional-coordinates": {
    make(n) {
      return {
        prompt: `Dist. (-1/2,-1) to (${6 * n - 1}/2,${4 * n - 1})`,
        work: [
          `${6 * n - 1}/2 + 1/2 = ${3 * n}`,
          `${4 * n - 1} + 1 = ${4 * n}`,
          `${square(3 * n)} + ${square(4 * n)} = ${25 * n * n}`,
        ],
        value: String(5 * n),
      };
    },
    pattern: /^Dist\. \((-1)\/2,(-1)\) to \(([1-9]\d*)\/2,([1-9]\d*)\)$/,
    scale: ([twiceX, , twiceNextX]) => (twiceNextX - twiceX) / 6,
    solve: ([twiceX, y, twiceNextX, nextY], n) =>
      nextY - y === 4 * n ? integerLength(((twiceNextX - twiceX) / 2) ** 2 + (nextY - y) ** 2) : null,
  },
  intersection: {
    make(n) {
      return {
        prompt: `y=x,y=${2 * n}-x meet; dist. (${4 * n},${5 * n})`,
        work: [
          `${2 * n} ÷ 2 = ${n}`,
          `${4 * n} - ${n} = ${3 * n}`,
          `${5 * n} - ${n} = ${4 * n}`,
          `${square(3 * n)} + ${square(4 * n)} = ${25 * n * n}`,
        ],
        value: String(5 * n),
      };
    },
    pattern: /^y=x,y=([1-9]\d*)-x meet; dist\. \(([1-9]\d*),([1-9]\d*)\)$/,
    scale: ([intercept]) => intercept / 2,
    solve: ([intercept, x, y], n) =>
      x === 4 * n && y === 5 * n ? integerLength((x - intercept / 2) ** 2 + (y - intercept / 2) ** 2) : null,
  },
} satisfies Record<string, Form>;

function triangleShape(id: string, version: number, forms: Readonly<Record<string, Form>>): Shape<Limits, Question> {
  const modes = Object.keys(forms);
  const lengthOf = (q: Question) => forms[q.mode].make(q.scale);
  const answer = (q: Question) => answerOf(lengthOf(q).value);
  const list = ({ mode, scale }: Limits) =>
    (mode === "any" ? modes : [mode]).flatMap((m) =>
      Array.from({ length: scale.max - scale.min + 1 }, (_, i) => ({ mode: m, scale: scale.min + i })),
    );
  return {
    id,
    version,
    answerKind: "simplest-radical",
    readLimits: (raw) =>
      readLimitsThat<Limits>(readLimitFields(raw, { scale: scales }, { mode: [...modes, "any"] }), (l) => list(l).length),
    ...smallSpace({
      list,
      item: (question) => ({ question, answer: answer(question) }),
      difficulty: (q) => 10 * modes.indexOf(q.mode) + q.scale,
      width: (q) => lengthOf(q).prompt.length,
    }),
    answer,
    face: (q) => expressionFace(lengthOf(q).prompt),
    steps(q) {
      const { work, value } = lengthOf(q);
      return [...work, value].map((text) => ({ text, marks: [] }));
    },
    solveAgain(rows) {
      const prompt = expressionOf(rows);
      if (!prompt) return null;
      for (const mode of modes) {
        const form = forms[mode];
        const match = form.pattern.exec(prompt);
        if (!match) continue;
        const values = match.slice(1).map(Number);
        const scale = form.scale(values);
        if (!Number.isInteger(scale) || scale < scales.min || scale > scales.max) return null;
        const value = form.solve(values, scale);
        return value === null ? null : { question: { mode, scale }, answer: answerOf(value) };
      }
      return null;
    },
  };
}

export const rightTriangle = triangleShape("geometry.right-triangle", 1, rightTriangleForms);
export const triangleDistance = triangleShape("geometry.triangle-distance", 2, triangleDistanceForms);
