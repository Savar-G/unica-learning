// Level 9 placement graph-reading items (bank v2): one shape for each graph topic, 9-11 to 9-17. Each question is a
// graph in the shared description (graph-spec.ts) and one full-sentence question about it, answered by typing one
// number or an x and y pair. The graph is drawn on the placement screen; the prompt starts with the graph in words,
// which is also what a screen reader hears in place of the picture. Every key is a grid intersection or a whole number
// read between two of them, so a child never estimates.
import { answerLine, mathToken, wordToken, type Answer, type StoryFace } from "../contract";
import { PLACEMENT_AXES, describeGraph, graphPrompt, lineY, type GraphSpec } from "../graph-spec";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Pair = [number, number];
interface Reading {
  id: string;
  /** Raised when the printed words change; 1 when left out. */
  version?: number;
  /** The Level 9 topic it places. */
  topic: string;
  answerKind: "signed-number" | "solution-pair";
  /** The two limits, each a range of whole numbers, in question order. */
  limits: readonly [string, Range][];
  graph(a: number, b: number): GraphSpec;
  question: string;
  key(a: number, b: number): number | Pair;
  steps(a: number, b: number): string[];
  /** The key, found again from the graph alone. */
  read(spec: GraphSpec): number | Pair | null;
}

const graph = (parts: Partial<GraphSpec>): GraphSpec => ({ axes: PLACEMENT_AXES, lines: [], parabola: null, points: [], ...parts });
const p = (x: number, y: number) => ({ x, y });
const pair = ([x, y]: Pair) => `(${x}, ${y})`;
const whole = (n: number) => Number.isInteger(n) ? n || 0 : null;
const wholePair = (x: number, y: number): Pair | null => {
  const [a, b] = [whole(x), whole(y)];
  return a === null || b === null ? null : [a, b];
};

const READINGS: readonly Reading[] = [
  {
    id: "graph.read-slope", topic: "9-11", answerKind: "signed-number",
    limits: [["slope", { min: -3, max: 3 }], ["intercept", { min: -2, max: 2 }]],
    graph: (m, b) => graph({ lines: [{ slope: m, intercept: b }], points: [p(-1, b - m), p(1, b + m)] }),
    question: "What is the slope of the line shown?",
    key: m => m,
    steps: (m, b) => [`((${b + m}) - (${b - m})) ÷ 2 = ${m}`, String(m)],
    read: ({ lines, points }) => lines.length === 1 && points.length === 2 ? whole(lines[0].slope) : null,
  },
  {
    id: "graph.read-y-intercept", topic: "9-12", answerKind: "signed-number",
    limits: [["slope", { min: -2, max: 2 }], ["intercept", { min: -3, max: 3 }]],
    graph: (m, b) => graph({ lines: [{ slope: m, intercept: b }] }),
    question: "What is the y-intercept of the line shown?",
    key: (_, b) => b,
    steps: (m, b) => [`(${b + m}) - (${m}) = ${b}`, String(b)],
    read: ({ lines, points }) => lines.length === 1 && points.length === 0 ? whole(lines[0].intercept) : null,
  },
  {
    id: "graph.read-x-intercept", topic: "9-13", answerKind: "signed-number",
    limits: [["root", { min: -3, max: 3 }], ["rise", { min: 1, max: 2 }]],
    graph: (r, m) => graph({ points: [p(r - 2, -2 * m), p(r + 1, m)] }),
    question: "A straight line passes through both marked points. At what value of x does it cross the x-axis?",
    key: r => r,
    steps: (r, m) => [`((${m}) - (${-2 * m})) ÷ 3 = ${m}`, `(${r + 1}) - (${m}) ÷ (${m}) = ${r}`, String(r)],
    read({ lines, points: [a, b, ...rest] }) {
      if (lines.length || !a || !b || rest.length || a.x === b.x || a.y === b.y) return null;
      return whole(a.x - a.y * (b.x - a.x) / (b.y - a.y));
    },
  },
  {
    id: "graph.read-meet", topic: "9-14", answerKind: "solution-pair",
    limits: [["x", { min: -3, max: 3 }], ["y", { min: -3, max: 3 }]],
    graph: (x, y) => graph({ lines: [{ slope: 2, intercept: y - 2 * x }, { slope: -1, intercept: y + x }] }),
    question: "At what point do the two lines meet?",
    key: (x, y) => [x, y],
    steps: (x, y) => [`((${y + x}) - (${y - 2 * x})) ÷ (2 - (-1)) = ${x}`, `2 × (${x}) + (${y - 2 * x}) = ${y}`, pair([x, y])],
    read({ lines: [f, g, ...rest] }) {
      if (!f || !g || rest.length || f.slope === g.slope) return null;
      const x = (g.intercept - f.intercept) / (f.slope - g.slope);
      return wholePair(x, lineY(f, x));
    },
  },
  {
    id: "graph.read-vertex", topic: "9-15", answerKind: "solution-pair",
    limits: [["h", { min: -3, max: 3 }], ["k", { min: -4, max: 1 }]],
    graph: (h, k) => graph({ parabola: { a: 1, h, k } }),
    question: "What is the vertex of the parabola shown?",
    key: (h, k) => [h, k],
    steps: (h, k) => [`((${h - 1}) + (${h + 1})) ÷ 2 = ${h}`, `(${k + 1}) - 1 = ${k}`, pair([h, k])],
    read: ({ lines, parabola }) => !lines.length && parabola?.a === 1 ? wholePair(parabola.h, parabola.k) : null,
  },
  {
    id: "graph.read-turning-point", topic: "9-16", answerKind: "solution-pair",
    limits: [["h", { min: -3, max: 3 }], ["k", { min: -1, max: 4 }]],
    graph: (h, k) => graph({ parabola: { a: -1, h, k } }),
    question: "The parabola shown opens downward. What is its vertex?",
    key: (h, k) => [h, k],
    steps: (h, k) => [`((${h - 1}) + (${h + 1})) ÷ 2 = ${h}`, `(${k - 1}) + 1 = ${k}`, pair([h, k])],
    read: ({ lines, parabola }) => !lines.length && parabola?.a === -1 ? wholePair(parabola.h, parabola.k) : null,
  },
  {
    id: "graph.read-line-parabola", version: 2, topic: "9-17", answerKind: "solution-pair",
    limits: [["h", { min: -4, max: 2 }], ["slope", { min: 1, max: 3 }]],
    graph: (h, s) => graph({ lines: [{ slope: s, intercept: -4 - s * h }], parabola: { a: 1, h, k: -4 } }),
    question: "The line meets the parabola at two points. What is the meeting point with the greater x-coordinate?",
    key: (h, s) => [h + s, s * s - 4],
    steps: (h, s) => [`(${h}) + ${s} = ${h + s}`, `${s} × ${s} + (-4) = ${s * s - 4}`, pair([h + s, s * s - 4])],
    read({ lines: [line, ...rest], parabola }) {
      if (!line || rest.length || !parabola) return null;
      // a(x − h)² + k = mx + c: the root of greater x.
      const b = -2 * parabola.a * parabola.h - line.slope, c = parabola.a * parabola.h ** 2 + parabola.k - line.intercept;
      const disc = b * b - 4 * parabola.a * c;
      if (disc <= 0) return null;
      const x = (-b + Math.sqrt(disc)) / (2 * parabola.a);
      return wholePair(x, lineY(line, x));
    },
  },
];

type Limits = Record<string, Range>;
export interface GraphReadingQuestion { a: number; b: number }

const answerOf = (kind: Reading["answerKind"], key: number | Pair): Answer => ({
  parts: [{ name: "answer", kind, value: typeof key === "number" ? String(key) : pair(key) }],
});
/** The prompt: the graph in words, then the question, as one paragraph. */
export function graphReadingPrompt(reading: Pick<Reading, "graph" | "question">, { a, b }: GraphReadingQuestion): string {
  return `${describeGraph(reading.graph(a, b))} ${reading.question}`;
}
const faceOf = (prompt: string): StoryFace => ({
  kind: "story", tokens: prompt.split(" ").map(word => /\d/.test(word) ? mathToken(word) : wordToken(word)), blank: "answer",
});

function shapeOf(reading: Reading): Shape<Limits, GraphReadingQuestion> {
  const [[first, firstRange], [second, secondRange]] = reading.limits;
  const list = (limits: Limits): GraphReadingQuestion[] => {
    const out: GraphReadingQuestion[] = [];
    for (let a = limits[first].min; a <= limits[first].max; a++) for (let b = limits[second].min; b <= limits[second].max; b++) out.push({ a, b });
    return out;
  };
  const answer = ({ a, b }: GraphReadingQuestion) => answerOf(reading.answerKind, reading.key(a, b));
  const prompt = (q: GraphReadingQuestion) => graphReadingPrompt(reading, q);
  return {
    id: reading.id, version: reading.version ?? 1, answerKind: reading.answerKind,
    readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { [first]: firstRange, [second]: secondRange }, {}), l => list(l).length),
    ...smallSpace({
      list, item: question => ({ question, answer: answer(question) }),
      difficulty: ({ a, b }) => Math.abs(a) + Math.abs(b),
      // The answer box is what can be too narrow: a prompt of any length flows over the story's lines.
      width: q => answerLine(answer(q)).length,
    }),
    answer,
    face: q => faceOf(prompt(q)),
    steps: ({ a, b }) => reading.steps(a, b).map(text => ({ text, marks: [] })),
    solveAgain([row, ...rest]) {
      const read = rest.length === 0 && row ? graphPrompt(row) : null;
      if (!read || read.question !== reading.question || row !== `${read.description} ${read.question}□`) return null;
      const key = reading.read(read.spec);
      if (key === null) return null;
      for (let a = firstRange.min; a <= firstRange.max; a++) for (let b = secondRange.min; b <= secondRange.max; b++) {
        if (describeGraph(reading.graph(a, b)) === read.description) return { question: { a, b }, answer: answerOf(reading.answerKind, key) };
      }
      return null;
    },
  };
}

export const [graphReadSlope, graphReadYIntercept, graphReadXIntercept, graphReadMeet, graphReadVertex, graphReadTurningPoint, graphReadLineParabola] = READINGS.map(shapeOf);

/**
 * The graph-reading items the Level 9 placement draft lists: the topic each places, its shape and its widest
 * limits, and the answer form of the test row. The draft uses narrower limits.
 */
export const GRAPH_READING_ITEMS: readonly { topic: string; shape: string; form: "number" | "solution_pair"; limits: Limits }[] =
  READINGS.map(r => ({ topic: r.topic, shape: r.id, form: r.answerKind === "signed-number" ? "number" : "solution_pair", limits: Object.fromEntries(r.limits) }));

/** The graph of a graph-reading question: what the screen draws. Null for another shape. */
export function graphReadingSpec(shape: string, { a, b }: GraphReadingQuestion): GraphSpec | null {
  return READINGS.find(r => r.id === shape)?.graph(a, b) ?? null;
}
