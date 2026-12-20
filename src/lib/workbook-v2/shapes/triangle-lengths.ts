import { diagramLabel, diagramValues, type LengthDiagram } from "../layout/length-diagram";
import { isRecord } from "../fields";
import type { Answer, Ink } from "../contract";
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
        prompt: `Both triangles are 45°–45°–90°. AB = AC = ${n}. BC is a leg of triangle BCD, and CD is its hypotenuse. Find CD.`,
        work: [`(${square(n)} + ${square(n)}) × 2 = ${4 * n * n}`],
        value: String(2 * n),
      };
    },
    pattern: /^(?:45s: leg |Both triangles are 45°–45°–90°\. AB = AC = )([1-9]\d*)(?:; hyp\. as leg; hyp\.|\. BC is a leg of triangle BCD, and CD is its hypotenuse\. Find CD\.)$/,
    scale: ([leg]) => leg,
    solve: ([leg]) => integerLength(4 * leg ** 2),
  },
  "similar-alternate": {
    make(n) {
      const leg = 5 * (n + 1);
      return {
        prompt: `Similar: legs 5,${leg}; hyp. 13, ?`,
        work: [`${leg} ÷ 5 × 13 = ${13 * (n + 1)}`],
        value: String(13 * (n + 1)),
      };
    },
    pattern: /^Similar: legs (5),([1-9]\d*); hyp\. (13), \?$/,
    scale: ([short, long]) => long / short - 1,
    solve: ([short, long, hyp]) => String((long * hyp) / short),
  },
} satisfies Record<string, Form>;

function intersectionVariant(slope: number, shift: number, dx: number, dy: number): Form {
  const first = slope === 1 ? `x+${shift}` : `${slope}x`;
  const divisor = slope + 1;
  return {
    make(n) {
      const x = n, y = slope * x + shift;
      return {
        prompt: `y=${first},y=${divisor * n + shift}-x meet; dist. (${x + n * dx},${y + n * dy})`,
        work: [`The lines meet at (${x}, ${y}).`, `${square(dx * n)} + ${square(dy * n)} = ${(dx ** 2 + dy ** 2) * n ** 2}`],
        value: String(Math.hypot(dx, dy) * n),
      };
    },
    pattern: new RegExp(`^y=${first.replace("+", "\\+")},y=(\\d+)-x meet; dist\\. \\(([-\\d]+),([-\\d]+)\\)$`),
    scale: ([intercept]) => (intercept - shift) / divisor,
    solve: ([intercept, x, y], n) => {
      const at = (intercept - shift) / divisor;
      const vertical = intercept - at;
      return x === at + dx * n && y === vertical + dy * n
        ? integerLength((x - at) ** 2 + (y - vertical) ** 2) : null;
    },
  };
}

function alternateAltitude(past: boolean, vertical: number, horizontal: number, hypotenuse: number): Form {
  const foot = past ? "past A" : "on AB";
  return {
    make(n) {
      return {
        prompt: `Foot H ${foot}; PH${vertical * n},AH${horizontal * n}; PA`,
        work: [`${square(vertical * n)} + ${square(horizontal * n)} = ${(hypotenuse * n) ** 2}`],
        value: String(hypotenuse * n),
      };
    },
    pattern: new RegExp(`^Foot H ${foot}; PH([1-9]\\d*),AH([1-9]\\d*); PA$`),
    scale: ([height, length]) => height / vertical === length / horizontal ? height / vertical : NaN,
    solve: ([height, length]) => integerLength(height ** 2 + length ** 2),
  };
}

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
  "intersection-alternate": {
    make(n) {
      return {
        prompt: `y=x,y=${2 * n}-x meet; dist. (${-4 * n},${-11 * n})`,
        work: [
          `${2 * n} ÷ 2 = ${n}`,
          `${-4 * n} - ${n} = ${-5 * n}`,
          `${-11 * n} - ${n} = ${-12 * n}`,
          `${square(5 * n)} + ${square(12 * n)} = ${169 * n * n}`,
        ],
        value: String(13 * n),
      };
    },
    pattern: /^y=x,y=([1-9]\d*)-x meet; dist\. \((-[1-9]\d*),(-[1-9]\d*)\)$/,
    scale: ([intercept]) => intercept / 2,
    solve: ([intercept, x, y], n) =>
      x === -4 * n && y === -11 * n ? integerLength((x - intercept / 2) ** 2 + (y - intercept / 2) ** 2) : null,
  },
  "perpendicular-alternate": alternateAltitude(false, 8, 15, 17),
  "extended-alternate": alternateAltitude(true, 7, 24, 25),
  "intersection-double-alternate": intersectionVariant(2, 0, 3, -4),
  "intersection-offset-alternate": intersectionVariant(1, 1, -5, 12),
} satisfies Record<string, Form>;

function triangleShape(id: string, version: number, forms: Readonly<Record<string, Form>>): Shape<Limits, Question> {
  const modes = Object.keys(forms);
  const lengthOf = (q: Question) => forms[q.mode].make(q.scale);
  const answer = (q: Question) => answerOf(lengthOf(q).value);
  const list = ({ mode, scale }: Limits) =>
    (mode === "any" ? modes.filter(m => !m.endsWith("-alternate")) : [mode]).flatMap((m) =>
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
        if (!Number.isInteger(scale) || scale < scales.min || scale > scales.max) continue;
        const value = form.solve(values, scale);
        if (value !== null) return { question: { mode, scale }, answer: answerOf(value) };
      }
      return null;
    },
  };
}

export const rightTriangle = triangleShape("geometry.right-triangle", 2, rightTriangleForms);
export const triangleDistance = triangleShape("geometry.triangle-distance", 2, triangleDistanceForms);

export const specialTriangle = triangleShape("geometry.special-triangle", 2, {
  "short-leg": {
    make(n) {
      return { prompt: "30°–60°–90°: hyp. " + 2 * n + "; short leg",
        work: [2 * n + " ÷ 2 = " + n], value: String(n) };
    },
    pattern: /^30°–60°–90°: (?:hyp\.|hypotenuse) ([1-9]\d*); short leg$/,
    scale: ([hyp]) => hyp / 2,
    solve: ([hyp]) => String(hyp / 2),
  },
  "long-leg": {
    make(n) {
      return { prompt: "30°–60°–90°: hyp. " + 2 * n + "; long leg",
        work: [square(2 * n) + " - " + square(n) + " = " + 3 * n * n], value: timesRoot(n, 3) };
    },
    pattern: /^30°–60°–90°: (?:hyp\.|hypotenuse) ([1-9]\d*); long leg$/,
    scale: ([hyp]) => hyp / 2,
    solve: ([hyp], n) => exactRoot(hyp ** 2 - n ** 2),
  },
});

export function triangleLengthDiagram(shape: string | undefined, question: unknown): LengthDiagram | null {
  if (shape !== rightTriangle.id && shape !== triangleDistance.id && shape !== specialTriangle.id) return null;
  if (!isRecord(question) || typeof question.scale !== "number" || typeof question.mode !== "string") return null;
  const { scale: n, mode } = question;
  if (!Number.isInteger(n) || n < scales.min || n > scales.max) return null;
  const equal = shape === rightTriangle.id && mode === "isosceles";
  const shortLeg = shape === rightTriangle.id && mode === "leg";
  const labels = (base: string | number, vertical: string | number, hyp: string | number) => [
    diagramLabel([84, 110], "AB", base), diagramLabel([0, 63], "AC", vertical), diagramLabel([128, 38], "BC", hyp),
    { at: [45, 108] as const, text: "A" },
    { at: [equal ? 124 : shortLeg ? 140 : shape === specialTriangle.id ? 183 : 169, 108] as const, text: "B" },
    { at: [44, shortLeg ? 52 : 12] as const, text: "C" },
  ];
  const width = equal ? 80 : shortLeg ? 96 : shape === specialTriangle.id ? 80 * Math.sqrt(3) : 125;
  const height = shortLeg ? 40 : 80;
  const a = [85, 105] as const, b = [85 + width, 105] as const, c = [85, 105 - height] as const;
  const legs: LengthDiagram["segments"] = equal ? [[[125, 100], [125, 110]], [[80, 65], [90, 65]]] : [];
  const segments: LengthDiagram["segments"] = [[a, b], [a, c], [b, c], [[85, 95], [95, 95]], [[95, 95], [95, 105]], ...legs];
  if (shape === specialTriangle.id) {
    if (mode !== "long-leg" && mode !== "short-leg") return null;
    return {
      segments,
      labels: [...labels(mode === "long-leg" ? "?" : " ", mode === "short-leg" ? "?" : n, 2 * n)
        .filter(label => label.text !== "AB =  "),
        { at: [111, 88], text: "30°" }, { at: [55, 48], text: "60°" }],
    };
  }
  if (shape === rightTriangle.id) {
    if (mode === "leg") return { segments, labels: labels("?", 5 * n, 13 * n) };
    if (mode === "isosceles") return { segments, labels: labels(n, n, "?") };
    if (mode === "similar" || mode === "similar-alternate") {
      const [leg, otherLeg, hyp] = mode === "similar" ? [3, 4, 5] : [5, 12, 13];
      const d = [245, 105] as const, e = [358, 105] as const, f = [245, 30] as const;
      return {
        segments: [...segments, [d, e], [d, f], [e, f], [[245, 95], [255, 95]], [[255, 95], [255, 105]]],
        labels: [
          ...labels(leg, otherLeg, hyp), diagramLabel([262, 111], "DE", leg * (n + 1)), diagramLabel([304, 38], "EF", "?"),
          { at: [205, 108], text: "D" }, { at: [317, 108], text: "E" }, { at: [204, 17], text: "F" },
        ],
      };
    }
    if (mode === "joined-45s") {
      const leg = [85, 25] as const;
      const shared = [165, 105] as const;
      const other = [245, 25] as const;
      const lower = [85, 105] as const;
      return {
        segments: [[lower, shared], [lower, leg], [leg, shared], [leg, other], [shared, other],
          [[85, 95], [95, 95]], [[95, 95], [95, 105]], [[158, 98], [165, 91]], [[165, 91], [172, 98]],
          [[125, 100], [125, 110]], [[80, 65], [90, 65]],
          [[120, 70], [130, 60]], [[123, 73], [133, 63]], [[200, 60], [210, 70]], [[203, 57], [213, 67]]],
        labels: [
          diagramLabel([82, 110], "AB", n), diagramLabel([0, 63], "AC", n), diagramLabel([128, 7], "CD", "?"),
          { at: [44, 108], text: "A" }, { at: [124, 107], text: "B" },
          { at: [42, 12], text: "C" }, { at: [209, 12], text: "D" },
        ],
      };
    }
    return null;
  }
  if (mode === "radical-legs") return { segments, labels: labels("√" + 5 * n * n, "√" + 7 * n * n, "?") };
  if (mode.startsWith("perpendicular") || mode.startsWith("extended")) {
    const perpendicular = mode.startsWith("perpendicular");
    const extension = perpendicular ? [45, 105] as const : [248, 105] as const;
    const [height, length] = mode === "perpendicular-alternate" ? [8, 15] : mode === "extended-alternate" ? [7, 24] :
      perpendicular ? [5, 12] : [4, 3];
    return {
      segments: [...segments, [mode === "perpendicular" ? a : b, extension]],
      labels: [
        diagramLabel([84, 110], "AH", length * n),
        diagramLabel([0, 63], "PH", height * n),
        diagramLabel([128, 38], "PA", "?"),
        { at: [45, 108], text: "H" }, { at: [169, 108], text: "A" }, { at: [44, 12], text: "P" },
        { at: [extension[0] - 42, 87], text: "B" },
      ],
    };
  }
  return null;
}

export function triangleAnswerFromDiagram(shape: string, ink: readonly Ink[]): Answer | null {
  const values = diagramValues(ink);
  const squared = (value: string | undefined) => {
    const m = /^(√)?([1-9]\d*)$/.exec(value ?? "");
    return m ? m[1] ? Number(m[2]) : Number(m[2]) ** 2 : NaN;
  };
  const ab = squared(values.get("AB")), ac = squared(values.get("AC")), bc = squared(values.get("BC"));
  const radicand = shape === specialTriangle.id && values.get("AC") === "?" ? bc / 4
    : shape === specialTriangle.id && values.get("AB") === "?" ? bc - ac
    : shape === rightTriangle.id && values.get("EF") === "?" ? bc * squared(values.get("DE")) / ab
    : shape === rightTriangle.id && values.get("CD") === "?" ? 2 * (ab + ac)
    : shape === rightTriangle.id && values.get("AB") === "?" ? bc - ac
    : values.get("BC") === "?" ? ab + ac
    : shape === triangleDistance.id && values.get("PA") === "?" ? squared(values.get("AH")) + squared(values.get("PH"))
    : NaN;
  const value = Number.isSafeInteger(radicand) && radicand > 0 ? exactRoot(radicand) : null;
  return value === null ? null : answerOf(value);
}
