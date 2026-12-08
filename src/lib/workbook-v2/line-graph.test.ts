import { describe, expect, it } from "vitest";
import { isPrintable, type Rect } from "./contract";
import { overlaps } from "./checks/rects";
import { graphInk } from "./layout/graph-ink";
import { GRAPH_SHAPES, gridRect, isLineGraph, lineGraphOf, type GridPoint, type LineGraph } from "./line-graph";

const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const on = (p: GridPoint, slope: number, through: GridPoint) => Math.abs(p.y - through.y - slope * (p.x - through.x)) < 1e-9;
const slopeOf = ([a, b]: GridPoint[]) => (b.y - a.y) / (b.x - a.x);

/** Every question each graph shape can issue, with the lines the child must draw: [slope, a point] for each. */
function everyQuestion(): { shape: string; question: unknown; lines: [number, GridPoint][] }[] {
  const out: { shape: string; question: unknown; lines: [number, GridPoint][] }[] = [];
  for (const slope of range(-6, 6)) for (const n of range(-6, 6)) {
    for (const shape of ["line.point-slope", "line.intercept"]) out.push({ shape, question: { slope, ordinate: n }, lines: [[slope, { x: 2, y: n }]] });
    for (const shape of ["graph.line-slope", "line.equation"]) out.push({ shape, question: { slope, startY: n }, lines: [[slope, { x: n < 0 ? -3 : 0, y: n }]] });
  }
  for (const x of range(-9, 9)) for (const y of range(-9, 9)) out.push({ shape: "graph.line-grid", question: { rising: y - x, falling: y + x }, lines: [[1, { x, y }], [-1, { x, y }]] });
  const forms = { rising: [2, 1], opposite: [2, -1], halves: [0.5, -0.5] } as const;
  for (const [form, [m, n]] of Object.entries(forms)) for (const x of range(-4, 4)) for (const y of range(-4, 4)) {
    if (Number.isInteger(m * x)) out.push({ shape: "line.intersections", question: { form, a: y - m * x, b: y - n * x }, lines: [[m, { x, y }], [n, { x, y }]] });
  }
  return out;
}

describe("the key of a line drawing", () => {
  const all = everyQuestion();

  it("gives every issued question of every graph shape a valid grid whose lines are the question's lines", () => {
    expect(new Set(all.map(q => q.shape))).toEqual(GRAPH_SHAPES);
    for (const { shape, question, lines } of all) {
      const graph = lineGraphOf(shape, question);
      expect(graph && isLineGraph(graph), `${shape} ${JSON.stringify(question)}`).toBe(true);
      expect(graph!.lines.map(slopeOf)).toEqual(lines.map(([slope]) => slope));
      graph!.lines.forEach((key, i) => expect(key.every(p => on(p, lines[i][0], lines[i][1]))).toBe(true));
      // A printed cell is at least 9 image pixels at 150 pixels to the inch.
      expect(120 / graph!.cells * 150 / 72).toBeGreaterThanOrEqual(9);
    }
  });

  it("gives no grid for another shape or a malformed question", () => {
    expect(lineGraphOf("whole.add", { slope: 1, ordinate: 1 })).toBeNull();
    expect(lineGraphOf("line.point-slope", { slope: 1.5, ordinate: 1 })).toBeNull();
    expect(lineGraphOf("line.point-slope", { slope: 9, ordinate: 1 })).toBeNull();
    expect(lineGraphOf("line.intersections", { form: "steep", a: 0, b: 1 })).toBeNull();
    expect(lineGraphOf("graph.line-grid", { rising: 0, falling: 1 })).toBeNull();
  });

  it("accepts only a grid with visible axes and integer, collinear, ordered points inside it", () => {
    const good = lineGraphOf("line.point-slope", { slope: 1, ordinate: 1 })!;
    const edits: ((g: LineGraph) => unknown)[] = [
      g => ({ ...g, version: 2 }), g => ({ ...g, cells: 7 }), g => ({ ...g, cells: 25 }), g => ({ ...g, left: 1 }), g => ({ ...g, bottom: -20 }),
      g => ({ ...g, lines: [] }), g => ({ ...g, lines: [g.lines[0], g.lines[0], g.lines[0]] }),
      g => ({ ...g, lines: [[g.lines[0][0], g.lines[0][1], { x: 3, y: 3 }]] }), g => ({ ...g, lines: [[...g.lines[0]].reverse()] }),
      g => ({ ...g, lines: [g.lines[0].map(p => ({ ...p, x: p.x + 0.5 }))] }), g => ({ ...g, lines: [g.lines[0].map(p => ({ ...p, x: p.x + 9 }))] }),
    ];
    expect(isLineGraph(good)).toBe(true);
    for (const edit of edits) expect(isLineGraph(edit(good)), String(edit)).toBe(false);
  });

  it("prints each grid with its rules, printable labels that never overlap, and directions for one or two lines", () => {
    const area: Rect = { x: 100, y: 200, w: 370, h: 180 };
    for (const { shape, question } of everyQuestion()) {
      const graph = lineGraphOf(shape, question)!, ink = graphInk(area, graph);
      const texts = ink.flatMap(i => (i.kind === "text" ? [i] : []));
      expect(ink.filter(i => i.kind === "fill" && i.color === "graph-grey")).toHaveLength(2 * (graph.cells + 1));
      expect(texts.every(t => isPrintable(t.text))).toBe(true);
      for (const [i, a] of texts.entries()) for (const b of texts.slice(i + 1)) expect(overlaps(a.rect, b.rect), `${a.text} ${b.text}`).toBe(false);
      for (const i of ink) expect(i.rect.x >= area.x && i.rect.x + i.rect.w <= area.x + area.w && i.rect.y >= area.y && i.rect.y + i.rect.h <= area.y + area.h).toBe(true);
      expect(texts.some(t => t.text.includes("①") && t.text.includes("②"))).toBe(graph.lines.length === 2);
    }
    expect(gridRect(area)).toEqual({ x: 128, y: 206, w: 120, h: 120 });
  });
});
