import type { Rect } from "./contract";
import type { GraphAxes, GraphLine, GraphPoint as SpecPoint, GraphSpec } from "./graph-spec";

// Inlined (not imported from shapes/shape) so this module, which the print contract reaches, never pulls node:crypto into a client bundle.
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function wholeFields<K extends string>(given: unknown, names: readonly K[]): Record<K, number> | null {
  if (!isRecord(given)) return null;
  const out = {} as Record<K, number>;
  for (const name of names) {
    const value = given[name];
    if (typeof value !== "number" || !Number.isSafeInteger(value)) return null;
    out[name] = value;
  }
  return out;
}

export interface GridPoint { x: number; y: number }
export interface LineGraph {
  version: 1;
  left: number;
  bottom: number;
  cells: number;
  lines: GridPoint[][];
}

export const LINE_GRAPH_TEMPLATE = "line-graphs-1x3";
export const DRAWING_REGION = "drawing";
export const GRAPH_GREY = 184;
/** The grey of the rule under the time field (#52525B) and of the panel of a note (#F4F4F5), as the approved sheets print them. */
export const RULE_GREY = 83;
export const NOTE_GREY = 244;
/** The grey of the border of a carry place above a stack (#71717A) and of its paper (#FAFAFA), as Carry-final prints them. */
export const CARRY_GREY = 113;
export const CARRY_PAPER = 250;
/** The grey of each ink colour of the model, from 0 (black) to 255 (paper). */
export const INK_GREYS: Readonly<Record<string, number>> = { black: 0, "graph-grey": GRAPH_GREY, "rule-grey": RULE_GREY, "note-grey": NOTE_GREY, "carry-grey": CARRY_GREY, "carry-paper": CARRY_PAPER };
export const GRAPH_SHAPES = new Set(["line.point-slope", "line.intercept", "graph.line-slope", "line.equation", "line.intersections", "graph.line-grid"]);

function points(x: number, y: number, slope: number, line: number, run = 1): SpecPoint[] {
  return [-run, 0, run].map(dx => ({ x: x + dx, y: y + slope * dx, line }));
}
const keyLine = (x: number, y: number, slope: number) => ({ slope, intercept: y - slope * x });

/**
 * The graph a line drawing prints, as the shared graph description: its window, the lines the child draws and the
 * exact lattice points of each (the key), computed from the issued question independent of its boxed key.
 */
export function drawingSpecOf(shape: string, question: unknown): GraphSpec | null {
  let keys: SpecPoint[][];
  let lines: GraphLine[];
  if (shape === "line.point-slope" || shape === "line.intercept") {
    const q = wholeFields(question, ["slope", "ordinate"]);
    if (!q || Math.abs(q.slope) > 6 || Math.abs(q.ordinate) > 6) return null;
    keys = [points(2, q.ordinate, q.slope, 0)];
    lines = [keyLine(2, q.ordinate, q.slope)];
  } else if (shape === "graph.line-slope" || shape === "line.equation") {
    const q = wholeFields(question, ["slope", "startY"]);
    if (!q || Math.abs(q.slope) > 6 || Math.abs(q.startY) > 6) return null;
    const x = q.startY < 0 ? -2 : 1;
    keys = [points(x, q.startY + q.slope, q.slope, 0)];
    lines = [keyLine(x, q.startY + q.slope, q.slope)];
  } else if (shape === "graph.line-grid") {
    const q = wholeFields(question, ["rising", "falling"]);
    if (!q) return null;
    const x = (q.falling - q.rising) / 2, y = x + q.rising;
    if (![x, y].every(n => Number.isInteger(n) && Math.abs(n) <= 9)) return null;
    keys = [points(x, y, 1, 0), points(x, y, -1, 1)];
    lines = [keyLine(x, y, 1), keyLine(x, y, -1)];
  } else if (shape === "line.intersections") {
    const q = wholeFields(question, ["a", "b"]);
    if (!q || !isRecord(question)) return null;
    const slopes = question.form === "rising" ? [2, 1] : question.form === "opposite" ? [2, -1] : question.form === "halves" ? [0.5, -0.5] : null;
    if (!slopes) return null;
    const [m, n] = slopes, x = (q.b - q.a) / (m - n), y = m * x + q.a;
    if (![x, y].every(v => Number.isInteger(v) && Math.abs(v) <= 4)) return null;
    keys = [points(x, y, m, 0, m === 0.5 ? 2 : 1), points(x, y, n, 1, n === -0.5 ? 2 : 1)];
    lines = [keyLine(x, y, m), keyLine(x, y, n)];
  } else return null;
  const extent = (axis: "x" | "y") => {
    const values = keys.flat().map(p => p[axis]);
    return [Math.min(-2, ...values) - 1, Math.max(2, ...values) + 1] as const;
  };
  const [left, right] = extent("x"), [bottom, top] = extent("y");
  const cells = Math.max(right - left, top - bottom, 8);
  const x = left - Math.floor((cells - right + left) / 2), y = bottom - Math.floor((cells - top + bottom) / 2);
  return { axes: { x: { min: x, max: x + cells }, y: { min: y, max: y + cells }, step: 1 }, lines, parabola: null, points: keys.flat() };
}

/** The printed key of a line drawing, from its graph description: the window and the key points of each line. */
export function lineGraphOfSpec({ axes, lines, points: all }: GraphSpec): LineGraph {
  return {
    version: 1, left: axes.x.min, bottom: axes.y.min, cells: axes.x.max - axes.x.min,
    lines: lines.map((_, i) => all.filter(p => p.line === i).map(({ x, y }) => ({ x, y }))),
  };
}

/** The graph description of a printed key, so the print layout rules the same grid the screen would. */
export const lineGraphAxes = ({ left, bottom, cells }: LineGraph): GraphAxes =>
  ({ x: { min: left, max: left + cells }, y: { min: bottom, max: bottom + cells }, step: 1 });

/** The exact lattice points are computed from the issued question, independent of its boxed key. */
export function lineGraphOf(shape: string, question: unknown): LineGraph | null {
  const spec = drawingSpecOf(shape, question);
  return spec && lineGraphOfSpec(spec);
}

export function isLineGraph(value: unknown): value is LineGraph {
  if (!isRecord(value)) return false;
  const { left, bottom, cells, lines } = value;
  if (value.version !== 1 || typeof left !== "number" || typeof bottom !== "number" || typeof cells !== "number" ||
      ![left, bottom, cells].every(Number.isInteger) || cells < 8 || cells > 24 ||
      left >= 0 || bottom >= 0 || left + cells <= 0 || bottom + cells <= 0 ||
      !Array.isArray(lines) || lines.length < 1 || lines.length > 2) return false;
  return lines.every(line => Array.isArray(line) && line.length === 3 &&
    line.every((p, i) => isRecord(p) && typeof p.x === "number" && typeof p.y === "number" &&
      Number.isInteger(p.x) && Number.isInteger(p.y) && p.x > left && p.x < left + cells &&
      p.y > bottom && p.y < bottom + cells && (i === 0 || p.x > line[i - 1].x)) &&
    (line[1].x - line[0].x) * (line[2].y - line[0].y) === (line[1].y - line[0].y) * (line[2].x - line[0].x));
}

/** The printed grid, in points: its side between the centres of the outside rules, and the width of each rule and of the two axes. */
export const GRID_SIZE = 120, RULE_WIDTH = 1.35, AXIS_WIDTH = 2.5;

/** The printed grid spans this rectangle between the centres of its outside rules. */
export const gridRect = ({ x, y }: Rect): Rect => ({ x: x + 28, y: y + 6, w: GRID_SIZE, h: GRID_SIZE });
