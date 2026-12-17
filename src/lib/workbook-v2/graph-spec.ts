// One description of a coordinate graph that both the printed workbook and the child's placement screen draw from, so
// the two cannot drift: its axes and grid step, its lines (slope and intercept), at most one parabola (a, h, k) and its
// points. The print layout (layout/graph-ink.ts, line-graph.ts, shapes/parabola-grid.ts) and the screen
// (components/placement-graph.tsx) both read it. No server or Node imports: safe for the browser.

export interface AxisRange { min: number; max: number }
export interface GraphAxes { x: AxisRange; y: AxisRange; step: number }
/** y = slope · x + intercept. */
export interface GraphLine { slope: number; intercept: number }
/** y = a · (x − h)² + k. */
export interface GraphParabola { a: number; h: number; k: number }
/**
 * A point of the graph. `label` is shown beside it. `line` names the line (by index) the point is a key point of; the
 * print key of a line drawing is made of those points, and the screen leaves them undrawn.
 */
export interface GraphPoint { x: number; y: number; label?: string; line?: number }
export interface GraphSpec {
  axes: GraphAxes;
  lines: GraphLine[];
  parabola: GraphParabola | null;
  points: GraphPoint[];
}

/** The window of every placement graph: −6 to 6 on both axes, one grid line for each whole number. */
export const PLACEMENT_AXES: GraphAxes = { x: { min: -6, max: 6 }, y: { min: -6, max: 6 }, step: 1 };

/** The value of each grid line along one axis, from the least. */
export function gridValues({ min, max }: AxisRange, step: number): number[] {
  const out: number[] = [];
  for (let i = 0; min + i * step <= max + 1e-9; i++) out.push(min + i * step);
  return out;
}

/** The grid lines of a graph along both axes: what print and screen both rule, with the axes where the value is 0. */
export function gridOf(axes: GraphAxes): { x: number[]; y: number[] } {
  return { x: gridValues(axes.x, axes.step), y: gridValues(axes.y, axes.step) };
}

export const lineY = ({ slope, intercept }: GraphLine, x: number): number => slope * x + intercept;
export const parabolaY = ({ a, h, k }: GraphParabola, x: number): number => a * (x - h) ** 2 + k;

/** The line through two points with different x. */
export function lineThrough(p: { x: number; y: number }, q: { x: number; y: number }): GraphLine {
  const slope = (q.y - p.y) / (q.x - p.x);
  return { slope, intercept: p.y - slope * p.x || 0 };
}

const inside = (axes: GraphAxes, p: { x: number; y: number }) =>
  p.x > axes.x.min && p.x < axes.x.max && p.y > axes.y.min && p.y < axes.y.max;

// ---------- The written description: the text alternative of the picture, and how a prompt carries it ----------

const num = (n: number) => String(n);
const pointText = (p: { x: number; y: number }) => `(${num(p.x)}, ${num(p.y)})`;
const listText = (items: string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** The whole-number points of a line inside the window, from the left. */
function latticeOf(axes: GraphAxes, line: GraphLine): { x: number; y: number }[] {
  return gridValues(axes.x, 1).map(x => ({ x, y: lineY(line, x) })).filter(p => Number.isInteger(p.y) && inside(axes, p));
}

/** "first" is the wording a graph with a line and a parabola had at first: it could name a meeting point. Read, never written. */
type Wording = "current" | "first";

/** Whether a point lies on both the parabola and a line. The words leave these out, since a question can ask for one. */
const meets = (spec: GraphSpec, p: { x: number; y: number }) => {
  const on = (y: number) => Math.abs(y - p.y) < 1e-9;
  return spec.parabola !== null && on(parabolaY(spec.parabola, p.x)) && spec.lines.some(line => on(lineY(line, p.x)));
};

/**
 * The two points that name a line in words: its marked points when two lie on it, else its outermost whole-number
 * points that are not on the parabola.
 */
function namingPoints(spec: GraphSpec, line: GraphLine, wording: Wording): { x: number; y: number }[] | null {
  const marked = spec.points.filter(p => p.line === undefined && Math.abs(lineY(line, p.x) - p.y) < 1e-9);
  if (marked.length === 2) return marked;
  const lattice = latticeOf(spec.axes, line).filter(p => wording === "first" || !meets(spec, p));
  return lattice.length >= 2 ? [lattice[0], lattice[lattice.length - 1]] : null;
}

/**
 * The three points that name a parabola in words, none of them its vertex: at h − 1, h + 1 and h + 2. With a line in the
 * graph, a meeting point gives way to the next of h − 2, h + 3 and h − 3 inside the window.
 */
function parabolaPoints(spec: GraphSpec, parabola: GraphParabola, wording: Wording): { x: number; y: number }[] | null {
  const steps = spec.lines.length && wording === "current" ? [-1, 1, 2, -2, 3, -3] : [-1, 1, 2];
  const points = steps.map(step => ({ x: parabola.h + step, y: parabolaY(parabola, parabola.h + step) }))
    .filter(p => Number.isInteger(p.y) && inside(spec.axes, p) && (wording === "first" || !meets(spec, p))).slice(0, 3);
  return points.length === 3 ? points.sort((p, q) => p.x - q.x) : null;
}

/**
 * The graph in words, one sentence for each thing it shows. It is what a screen reader hears in place of the picture,
 * and a placement prompt starts with it, so the frozen prompt alone gives the screen its graph. Only placement graphs
 * (the placement window, whole-number points) have a description; null for any other.
 */
export function describeGraph(spec: GraphSpec): string | null {
  return graphWords(spec, "current");
}

function graphWords(spec: GraphSpec, wording: Wording): string | null {
  if (JSON.stringify(spec.axes) !== JSON.stringify(PLACEMENT_AXES)) return null;
  const free = spec.points.filter(p => p.line === undefined);
  if (free.length !== spec.points.length || !free.every(p => Number.isInteger(p.x) && Number.isInteger(p.y) && inside(spec.axes, p) && p.label === undefined)) return null;
  const sentences: string[] = [];
  const named = new Set<string>();
  for (const line of spec.lines) {
    const points = namingPoints(spec, line, wording);
    if (!points) return null;
    const marked = points.every(p => free.some(f => f.x === p.x && f.y === p.y));
    if (marked) points.forEach(p => named.add(pointText(p)));
    sentences.push(`A line passes through ${marked ? "the marked points " : ""}${listText(points.map(pointText))}.`);
  }
  if (spec.parabola) {
    const points = parabolaPoints(spec, spec.parabola, wording);
    if (!points) return null;
    sentences.push(`A parabola passes through ${listText(points.map(pointText))}.`);
  }
  const rest = free.filter(p => !named.has(pointText(p)));
  if (rest.length === 1) sentences.push(`A point is marked at ${pointText(rest[0])}.`);
  else if (rest.length > 1) sentences.push(`${rest.length === 2 ? "Two" : rest.length === 3 ? "Three" : String(rest.length)} points are marked: ${listText(rest.map(pointText))}.`);
  return sentences.length ? sentences.join(" ") : null;
}

const POINT = /\((-?\d+), (-?\d+)\)/g;
const pointsIn = (text: string) => [...text.matchAll(POINT)].map(m => ({ x: Number(m[1]), y: Number(m[2]) }));
const SENTENCE = [
  /^A line passes through (?:the marked points )?\(-?\d+, -?\d+\) and \(-?\d+, -?\d+\)\.$/,
  /^A parabola passes through \(-?\d+, -?\d+\), \(-?\d+, -?\d+\) and \(-?\d+, -?\d+\)\.$/,
  /^A point is marked at \(-?\d+, -?\d+\)\.$/,
  /^(?:Two|Three|\d+) points are marked: \(-?\d+, -?\d+\)(?:, \(-?\d+, -?\d+\))* and \(-?\d+, -?\d+\)\.$/,
];

/** The parabola through three points, or null when they do not give one with a ≠ 0. */
function parabolaThrough([p, q, r]: { x: number; y: number }[]): GraphParabola | null {
  const a = ((r.y - p.y) / (r.x - p.x) - (q.y - p.y) / (q.x - p.x)) / (r.x - q.x);
  if (!Number.isFinite(a) || a === 0) return null;
  const b = (q.y - p.y) / (q.x - p.x) - a * (p.x + q.x);
  const c = p.y - a * p.x * p.x - b * p.x;
  const h = -b / (2 * a);
  return { a, h: h || 0, k: (c - a * h * h) || 0 };
}

/**
 * A placement prompt that starts with a graph description, read back: the graph, its description and the question that
 * follows (without a trailing printed blank). Null when the prompt has no graph. Reading is exact: the description
 * the graph gives must be the one in the prompt, so a prompt that names a graph in any other way gives none. A stored
 * prompt with the first wording keeps its graph, and its description comes back in the current wording.
 */
export function graphPrompt(prompt: string): { spec: GraphSpec; description: string; question: string } | null {
  const sentences = prompt.replace(/[□☐▢]\s*$/, "").trim().split(/(?<=[.?!])\s+/);
  let count = 0;
  while (count < sentences.length && SENTENCE.some(r => r.test(sentences[count]))) count++;
  if (count === 0 || count === sentences.length) return null;
  const spec: GraphSpec = { axes: PLACEMENT_AXES, lines: [], parabola: null, points: [] };
  for (const sentence of sentences.slice(0, count)) {
    const found = pointsIn(sentence);
    if (sentence.startsWith("A line")) {
      if (found[0].x === found[1].x) return null;
      spec.lines.push(lineThrough(found[0], found[1]));
      if (sentence.includes("marked")) spec.points.push(...found);
    } else if (sentence.startsWith("A parabola")) {
      const parabola = parabolaThrough(found);
      if (spec.parabola || !parabola) return null;
      spec.parabola = parabola;
    } else spec.points.push(...found);
  }
  const written = sentences.slice(0, count).join(" ");
  const description = describeGraph(spec);
  if (!description || (written !== description && written !== graphWords(spec, "first"))) return null;
  return { spec, description, question: sentences.slice(count).join(" ") };
}

/**
 * The height of every curve at each grid line of x, as the child reads it off the grid: a whole number, the two whole
 * numbers it lies between, or off the graph. It says where each curve is and never which rows agree.
 */
export function graphTable(spec: GraphSpec): { curves: string[]; rows: { x: string; heights: string[] }[] } {
  const said = (n: number) => n < 0 ? `−${-n}` : String(n);
  const height = (y: number) => {
    const near = Math.round(y);
    if (y > spec.axes.y.max + 1e-9 || y < spec.axes.y.min - 1e-9) return "off the graph";
    return Math.abs(y - near) < 1e-9 ? said(near) : `between ${said(Math.floor(y))} and ${said(Math.ceil(y))}`;
  };
  const { lines, parabola } = spec;
  return {
    curves: [...lines.map((_, i) => lines.length === 1 ? "Line" : `Line ${i + 1}`), ...(parabola ? ["Parabola"] : [])],
    rows: gridValues(spec.axes.x, spec.axes.step).map(x => ({
      x: said(x), heights: [...lines.map(line => height(lineY(line, x))), ...(parabola ? [height(parabolaY(parabola, x))] : [])],
    })),
  };
}

// ---------- The picture, in its own units: what the screen draws ----------

/** The side of one grid cell, the margin for the labels, and the weights of the rules, axes and curves, in picture units. */
export const PICTURE = { cell: 26, margin: 30, rule: 1, axis: 2.25, curve: 3.5, point: 5.5, label: 13 } as const;

export interface GraphPicture {
  width: number;
  height: number;
  /** The grid's clip rectangle. */
  plot: { x: number; y: number; w: number; h: number };
  rules: { x1: number; y1: number; x2: number; y2: number; axis: boolean }[];
  labels: { x: number; y: number; text: string; anchor: "middle" | "end" | "start" }[];
  /** One path for each line, then the parabola's. */
  curves: { d: string; kind: "line" | "parabola" }[];
  points: { cx: number; cy: number; label?: string }[];
  /** Picture coordinates of a graph point. */
  at(x: number, y: number): { px: number; py: number };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Where the screen draws each part of a graph. Labels sit outside the grid, so no curve or point covers them. */
export function graphPicture(spec: GraphSpec): GraphPicture {
  const { axes } = spec;
  const { cell, margin } = PICTURE;
  const unit = cell / axes.step;
  const w = (axes.x.max - axes.x.min) * unit, h = (axes.y.max - axes.y.min) * unit;
  const at = (x: number, y: number) => ({ px: round(margin + (x - axes.x.min) * unit), py: round(margin * 0.5 + (axes.y.max - y) * unit) });
  const grid = gridOf(axes);
  const top = at(0, axes.y.max).py, bottom = at(0, axes.y.min).py, left = at(axes.x.min, 0).px, right = at(axes.x.max, 0).px;
  const rules: GraphPicture["rules"] = [
    ...grid.x.map(x => ({ x1: at(x, 0).px, y1: top, x2: at(x, 0).px, y2: bottom, axis: x === 0 })),
    ...grid.y.map(y => ({ x1: left, y1: at(0, y).py, x2: right, y2: at(0, y).py, axis: y === 0 })),
  ].sort((a, b) => Number(a.axis) - Number(b.axis));
  // Whole numbers along both edges, so a child reads a coordinate straight across from the grid; 0 once, at the corner of the axes.
  const labels: GraphPicture["labels"] = [
    ...grid.x.filter(Number.isInteger).map(x => ({ x: at(x, 0).px, y: round(bottom + PICTURE.label + 6), text: x < 0 ? `−${-x}` : String(x), anchor: "middle" as const })),
    ...grid.y.filter(y => Number.isInteger(y) && y !== 0).map(y => ({ x: round(left - 7), y: round(at(0, y).py + PICTURE.label * 0.36), text: y < 0 ? `−${-y}` : String(y), anchor: "end" as const })),
    { x: round(right + 4), y: round(at(0, 0).py - 6), text: "x", anchor: "start" as const },
    { x: at(0, 0).px, y: round(top - 4), text: "y", anchor: "middle" as const },
  ];
  const lineCurves = spec.lines.map(line => {
    const p = at(axes.x.min, lineY(line, axes.x.min)), q = at(axes.x.max, lineY(line, axes.x.max));
    return { d: `M${p.px} ${p.py}L${q.px} ${q.py}`, kind: "line" as const };
  });
  const curves: GraphPicture["curves"] = [...lineCurves];
  if (spec.parabola) {
    const steps = 96, path: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const x = axes.x.min + (axes.x.max - axes.x.min) * i / steps, y = parabolaY(spec.parabola, x);
      // Points far above or below the window are held outside it, beyond the reach of one step, so the clipped curve keeps its true shape inside.
      const held = Math.max(axes.y.min - 6, Math.min(axes.y.max + 6, y));
      const p = at(x, held);
      path.push(`${i ? "L" : "M"}${p.px} ${p.py}`);
    }
    curves.push({ d: path.join(""), kind: "parabola" });
  }
  const points = spec.points.filter(p => p.line === undefined).map(p => ({ cx: at(p.x, p.y).px, cy: at(p.x, p.y).py, ...(p.label ? { label: p.label } : {}) }));
  return {
    width: round(margin * 1.5 + w + 14), height: round(margin * 1.5 + h + 8),
    plot: { x: left, y: top, w: round(right - left), h: round(bottom - top) },
    rules, labels, curves, points, at,
  };
}
