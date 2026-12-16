// The facts of the Level 9 graph-reading items (bank v2), one registration file for each shape in registrations/. Each writes every printed question by hand from
// its two numbers (the graph in words, then the question, then the blank) and works its key from them. It shares no
// code with shapes/graph-reading.ts or graph-spec.ts.
import type { Answer } from "../contract";
import { said } from "./fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "./shape-registration";

type Key = number | [number, number];
interface Facts {
  id: string;
  kind: "signed-number" | "solution-pair";
  names: [string, string];
  ranges: [[number, number], [number, number]];
  text(a: number, b: number): string;
  key(a: number, b: number): Key;
  steps(a: number, b: number): string[];
  /** A small space: two questions with the first number fixed. */
  small: [number, number, number];
  harder: { easier: [number, number]; harder: [number, number] };
  refused: string;
}

const at = (x: number, y: number) => `(${x}, ${y})`;
/** The two outermost whole-number points of y = mx + c strictly inside the −6 to 6 window, past any x left out. */
function ends(m: number, c: number, without: number[] = []): string {
  const xs: number[] = [];
  for (let x = -5; x <= 5; x++) if (Math.abs(m * x + c) <= 5 && !without.includes(x)) xs.push(x);
  const [first, last] = [xs[0], xs[xs.length - 1]];
  return `${at(first, m * first + c)} and ${at(last, m * last + c)}`;
}
/** Three points of y = (x − h)² − 4, worked by hand, without its vertex or the point slope s meets it at. */
function besideMeeting(h: number, s: number): string {
  const [two, one, afterOne, afterTwo, afterThree] = [at(h - 2, 0), at(h - 1, -3), at(h + 1, -3), at(h + 2, 0), at(h + 3, 5)];
  // At h = −4, the point two to the left is on the edge of the window.
  if (s === 1) return h === -4 ? `${one}, ${afterTwo} and ${afterThree}` : `${two}, ${one} and ${afterTwo}`;
  if (s === 2) return h === -4 ? `${one}, ${afterOne} and ${afterThree}` : `${two}, ${one} and ${afterOne}`;
  return `${one}, ${afterOne} and ${afterTwo}`;
}
const keyText = (key: Key) => typeof key === "number" ? String(key) : at(key[0], key[1]);

const FACTS: readonly Facts[] = [
  {
    id: "graph.read-slope", kind: "signed-number", names: ["slope", "intercept"], ranges: [[-3, 3], [-2, 2]],
    text: (m, b) => `A line passes through the marked points ${at(-1, b - m)} and ${at(1, b + m)}. What is the slope of the line shown?`,
    key: m => m,
    steps: (m, b) => [`((${b + m}) - (${b - m})) ÷ 2 = ${m}`, String(m)],
    small: [2, 0, 1], harder: { easier: [1, 0], harder: [-3, 2] }, refused: "A line passes through the marked points (-1, 0) and (2, 1). What is the slope of the line shown?□",
  },
  {
    id: "graph.read-y-intercept", kind: "signed-number", names: ["slope", "intercept"], ranges: [[-2, 2], [-3, 3]],
    text: (m, b) => `A line passes through ${ends(m, b)}. What is the y-intercept of the line shown?`,
    key: (_, b) => b,
    steps: (m, b) => [`(${b + m}) - (${m}) = ${b}`, String(b)],
    small: [1, -1, 0], harder: { easier: [1, 1], harder: [-2, 3] }, refused: "A line passes through (-2, -5) and (1, 4). What is the y-intercept of the line shown?□",
  },
  {
    id: "graph.read-x-intercept", kind: "signed-number", names: ["root", "rise"], ranges: [[-3, 3], [1, 2]],
    text: (r, m) => `Two points are marked: ${at(r - 2, -2 * m)} and ${at(r + 1, m)}. A straight line passes through both marked points. At what value of x does it cross the x-axis?`,
    key: r => r,
    steps: (r, m) => [`((${m}) - (${-2 * m})) ÷ 3 = ${m}`, `(${r + 1}) - (${m}) ÷ (${m}) = ${r}`, String(r)],
    small: [0, 1, 2], harder: { easier: [0, 1], harder: [-3, 2] }, refused: "Two points are marked: (-2, -2) and (2, 1). A straight line passes through both marked points. At what value of x does it cross the x-axis?□",
  },
  {
    id: "graph.read-meet", kind: "solution-pair", names: ["x", "y"], ranges: [[-3, 3], [-3, 3]],
    text: (x, y) => `A line passes through ${ends(2, y - 2 * x)}. A line passes through ${ends(-1, y + x)}. At what point do the two lines meet?`,
    key: (x, y) => [x, y],
    steps: (x, y) => [`((${y + x}) - (${y - 2 * x})) ÷ (2 - (-1)) = ${x}`, `2 × (${x}) + (${y - 2 * x}) = ${y}`, at(x, y)],
    small: [1, 1, 2], harder: { easier: [0, 1], harder: [-3, 3] }, refused: "A line passes through (-5, -4) and (5, 6). A line passes through (-5, -3) and (5, 7). At what point do the two lines meet?□",
  },
  {
    id: "graph.read-vertex", kind: "solution-pair", names: ["h", "k"], ranges: [[-3, 3], [-4, 1]],
    text: (h, k) => `A parabola passes through ${at(h - 1, k + 1)}, ${at(h + 1, k + 1)} and ${at(h + 2, k + 4)}. What is the vertex of the parabola shown?`,
    key: (h, k) => [h, k],
    steps: (h, k) => [`((${h - 1}) + (${h + 1})) ÷ 2 = ${h}`, `(${k + 1}) - 1 = ${k}`, at(h, k)],
    small: [2, -2, -1], harder: { easier: [0, -1], harder: [3, -4] }, refused: "A parabola passes through (-1, 2), (1, 2) and (2, 9). What is the vertex of the parabola shown?□",
  },
  {
    id: "graph.read-turning-point", kind: "solution-pair", names: ["h", "k"], ranges: [[-3, 3], [-1, 4]],
    text: (h, k) => `A parabola passes through ${at(h - 1, k - 1)}, ${at(h + 1, k - 1)} and ${at(h + 2, k - 4)}. The parabola shown opens downward. What is its vertex?`,
    key: (h, k) => [h, k],
    steps: (h, k) => [`((${h - 1}) + (${h + 1})) ÷ 2 = ${h}`, `(${k - 1}) + 1 = ${k}`, at(h, k)],
    small: [-1, 2, 3], harder: { easier: [0, 1], harder: [-3, 4] }, refused: "A parabola passes through (-1, 0), (1, 0) and (2, 3). The parabola shown opens downward. What is its vertex?□",
  },
  {
    id: "graph.read-line-parabola", kind: "solution-pair", names: ["h", "slope"], ranges: [[-4, 2], [1, 3]],
    text: (h, s) => `A line passes through ${ends(s, -4 - s * h, [h, h + s])}. A parabola passes through ${besideMeeting(h, s)}. The line meets the parabola at two points. What is the meeting point with the greater x-coordinate?`,
    key: (h, s) => [h + s, s * s - 4],
    steps: (h, s) => [`(${h}) + ${s} = ${h + s}`, `${s} × ${s} + (-4) = ${s * s - 4}`, at(h + s, s * s - 4)],
    small: [0, 1, 2], harder: { easier: [0, 1], harder: [-4, 3] }, refused: "A line passes through (-5, -5) and (5, 5). A parabola passes through (-1, -3), (1, -3) and (2, 0). The line meets the parabola at two points. What is the meeting point with the greater x-coordinate?□",
  },
];

function registration(f: Facts): ShapeRegistration {
  const [[a0, a1], [b0, b1]] = f.ranges;
  const [first, second] = f.names;
  const rows = (a: number, b: number): Rows => [`${f.text(a, b)}□`];
  const answer = (a: number, b: number): Answer => ({ parts: [{ name: "answer", kind: f.kind, value: keyText(f.key(a, b)) }] });
  const table = new Map<string, [number, number]>();
  for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) table.set(rows(a, b)[0], [a, b]);
  const r = (min: number, max: number) => ({ min, max });
  const wide = { [first]: r(a0, a1), [second]: r(b0, b1) };
  const [s, t, u] = f.small;
  return {
    id: f.id, working: "fractions",
    limits: { [first]: rangeLimit(a0, a1), [second]: rangeLimit(b0, b1) },
    read(printed) {
      const found = printed.length === 1 ? table.get(printed[0]) : undefined;
      if (!found) return null;
      const [a, b] = found;
      return { answer: answer(a, b), features: { [first]: a, [second]: b }, widths: { answer: keyText(f.key(a, b)).length }, steps: f.steps(a, b).map(said) };
    },
    space: [...table.keys()].map(row => [row]),
    cases: [{ name: "every graph", limits: wide }],
    smallSpaces: [{ name: "one fixed number", limits: { [first]: r(s, s), [second]: r(t, u) }, questions: [rows(s, t), rows(s, u)] }],
    witnesses: [
      { limit: first, limits: { ...wide, [first]: r(a0, a0) }, inside: rows(a0, b0), outside: rows(a0 + 1, b0) },
      { limit: second, limits: { ...wide, [second]: r(b0, b0) }, inside: rows(a0, b0), outside: rows(a0, b0 + 1) },
    ],
    harder: [{ name: "numbers further from 0", easier: rows(...f.harder.easier), harder: rows(...f.harder.harder) }],
    examples: [{ name: "far from the origin", rows: rows(a1, b0), answer: answer(a1, b0), steps: f.steps(a1, b0).map(said) }],
    refusedLimits: [{ name: "outside the window", raw: { ...wide, [first]: r(a0, a1 + 4) }, problem: `${first} must be from ${a0} to ${a1}` }],
    refusedRows: [{ name: "a graph the shape never draws", rows: [f.refused] }],
  };
}

/** The registration of one graph-reading shape. */
export function graphReadingRegistration(id: string): ShapeRegistration {
  const facts = FACTS.find(f => f.id === id);
  if (!facts) throw new Error(`no graph-reading facts for ${id}`);
  return registration(facts);
}
