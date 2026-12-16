import { describe, expect, it } from "vitest";
import { PLACEMENT_AXES, describeGraph, graphPicture, graphPrompt, graphTable, gridOf, type GraphSpec } from "./graph-spec";
import { graphInk } from "./layout/graph-ink";
import { drawingSpecOf, lineGraphAxes, lineGraphOf, lineGraphOfSpec } from "./line-graph";
import { parabolaGrid, parabolaGridSpec } from "./shapes/parabola-grid";

const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const area = { x: 100, y: 200, w: 370, h: 180 };

/** Some issued questions of each line drawing. */
const drawings: [string, unknown][] = [
  ["line.point-slope", { slope: 2, ordinate: -1 }], ["line.intercept", { slope: -3, ordinate: 4 }],
  ["graph.line-slope", { slope: 1, startY: -3 }], ["line.equation", { slope: -2, startY: 5 }],
  ["graph.line-grid", { rising: 1, falling: 5 }], ["line.intersections", { form: "halves", a: 1, b: 3 }],
];

/** A graph description that records which of its own fields each renderer reads. */
function watched(spec: GraphSpec): { spec: GraphSpec; reads: Set<string> } {
  const reads = new Set<string>();
  return { spec: new Proxy(spec, { get(target, name, receiver) { reads.add(String(name)); return Reflect.get(target, name, receiver); } }), reads };
}

describe("the graph description that print and screen share", () => {
  it("is what the print key of every line drawing is made from, unchanged", () => {
    for (const [shape, question] of drawings) {
      const spec = drawingSpecOf(shape, question)!;
      expect(lineGraphOfSpec(spec)).toEqual(lineGraphOf(shape, question));
      expect(lineGraphAxes(lineGraphOfSpec(spec))).toEqual(spec.axes);
      // Each key point lies on its line of the description.
      for (const p of spec.points) expect(spec.lines[p.line!].slope * p.x + spec.lines[p.line!].intercept).toBe(p.y);
    }
    expect(drawingSpecOf("whole.add", {})).toBeNull();
  });

  it("is the same object that the print renderer and the screen renderer both read, and they rule the same grid from it", () => {
    for (const [shape, question] of drawings) {
      const { spec, reads } = watched(drawingSpecOf(shape, question)!);
      const printed = graphInk(area, lineGraphOfSpec(spec));
      const printReads = new Set(reads);
      reads.clear();
      const screen = graphPicture(spec);
      expect(printReads.has("axes") && reads.has("axes")).toBe(true);
      expect(printReads.has("lines") && reads.has("lines")).toBe(true);
      // The same grid lines: one rule each way for each grid value, the axes where the value is 0.
      const grid = gridOf(spec.axes);
      expect(printed.filter(i => i.kind === "fill")).toHaveLength(grid.x.length + grid.y.length);
      expect(screen.rules).toHaveLength(grid.x.length + grid.y.length);
      expect(screen.rules.filter(r => r.axis)).toHaveLength(2);
      // Every number printed beside the grid is a number the screen shows too.
      const shown = new Set(screen.labels.map(l => l.text.replace("−", "-")));
      for (const ink of printed) if (ink.kind === "text" && /^-?\d+$/.test(ink.text)) expect(shown.has(ink.text), ink.text).toBe(true);
    }
  });

  it("gives parabola-grid its key from the vertex of its graph", () => {
    for (const x of range(-6, 6)) for (const y of range(-6, 6)) {
      const question = { linear: -2 * x || 0, constant: x * x + y };
      const { parabola } = parabolaGridSpec(question);
      expect(parabola).toEqual({ a: 1, h: -question.linear / 2, k: y });
      expect(parabolaGrid.answer(question).parts[0].value).toBe(`(${x}, ${y})`);
    }
  });
});

describe("a graph in words", () => {
  const spec = (parts: Partial<GraphSpec>): GraphSpec => ({ axes: PLACEMENT_AXES, lines: [], parabola: null, points: [], ...parts });

  it("reads back every placement graph exactly, and the question after it", () => {
    const graphs = [
      spec({ lines: [{ slope: 2, intercept: 1 }], points: [{ x: -1, y: -1 }, { x: 1, y: 3 }] }),
      spec({ lines: [{ slope: 0.5, intercept: -1 }] }),
      spec({ points: [{ x: -2, y: -4 }, { x: 1, y: 2 }] }),
      spec({ points: [{ x: 3, y: 3 }] }),
      spec({ lines: [{ slope: 2, intercept: 0 }, { slope: -1, intercept: 3 }] }),
      spec({ parabola: { a: -1, h: 2, k: 3 } }),
      spec({ lines: [{ slope: 1, intercept: -3 }], parabola: { a: 1, h: 1, k: -4 }, points: [{ x: 3, y: 0 }] }),
    ];
    for (const graph of graphs) {
      const description = describeGraph(graph)!;
      const read = graphPrompt(`${description} What is shown?□`);
      expect(read, description).toEqual({ spec: graph, description, question: "What is shown?" });
    }
  });

  // The first wording of the twelve Level 9 line and parabola questions, the current one, and the answer.
  it.each([
    ["A line passes through (-4, -5) and (5, 4). A parabola passes through (-4, -3), (-2, -3) and (-1, 0).",
      "A line passes through (-4, -5) and (5, 4). A parabola passes through (-5, 0), (-4, -3) and (-1, 0).", "(-2, -3)"],
    ["A line passes through (-3, -4) and (1, 4). A parabola passes through (-4, -3), (-2, -3) and (-1, 0).",
      "A line passes through (-2, -2) and (1, 4). A parabola passes through (-5, 0), (-4, -3) and (-2, -3).", "(-1, 0)"],
    ["A line passes through (-3, -4) and (0, 5). A parabola passes through (-4, -3), (-2, -3) and (-1, 0).",
      "A line passes through (-2, -1) and (-1, 2). A parabola passes through (-4, -3), (-2, -3) and (-1, 0).", "(0, 5)"],
    ["A line passes through (-3, -5) and (5, 3). A parabola passes through (-3, -3), (-1, -3) and (0, 0).",
      "A line passes through (-3, -5) and (5, 3). A parabola passes through (-4, 0), (-3, -3) and (0, 0).", "(-1, -3)"],
    ["A line passes through (-2, -4) and (2, 4). A parabola passes through (-3, -3), (-1, -3) and (0, 0).",
      "A line passes through (-1, -2) and (2, 4). A parabola passes through (-4, 0), (-3, -3) and (-1, -3).", "(0, 0)"],
    ["A line passes through (-2, -4) and (1, 5). A parabola passes through (-3, -3), (-1, -3) and (0, 0).",
      "A line passes through (-1, -1) and (0, 2). A parabola passes through (-3, -3), (-1, -3) and (0, 0).", "(1, 5)"],
    ["A line passes through (-2, -5) and (5, 2). A parabola passes through (-2, -3), (0, -3) and (1, 0).",
      "A line passes through (-2, -5) and (5, 2). A parabola passes through (-3, 0), (-2, -3) and (1, 0).", "(0, -3)"],
    ["A line passes through (-1, -4) and (3, 4). A parabola passes through (-2, -3), (0, -3) and (1, 0).",
      "A line passes through (0, -2) and (3, 4). A parabola passes through (-3, 0), (-2, -3) and (0, -3).", "(1, 0)"],
    ["A line passes through (-1, -4) and (2, 5). A parabola passes through (-2, -3), (0, -3) and (1, 0).",
      "A line passes through (0, -1) and (1, 2). A parabola passes through (-2, -3), (0, -3) and (1, 0).", "(2, 5)"],
    ["A line passes through (-1, -5) and (5, 1). A parabola passes through (-1, -3), (1, -3) and (2, 0).",
      "A line passes through (-1, -5) and (5, 1). A parabola passes through (-2, 0), (-1, -3) and (2, 0).", "(1, -3)"],
    ["A line passes through (0, -4) and (4, 4). A parabola passes through (-1, -3), (1, -3) and (2, 0).",
      "A line passes through (1, -2) and (4, 4). A parabola passes through (-2, 0), (-1, -3) and (1, -3).", "(2, 0)"],
    ["A line passes through (0, -4) and (3, 5). A parabola passes through (-1, -3), (1, -3) and (2, 0).",
      "A line passes through (1, -1) and (2, 2). A parabola passes through (-1, -3), (1, -3) and (2, 0).", "(3, 5)"],
  ])("keeps the graph of the first wording and describes it in the current one: %s", (first, current, answer) => {
    const question = "What is the meeting point with the greater x-coordinate?";
    const before = graphPrompt(`${first} ${question}`)!, now = graphPrompt(`${current} ${question}`)!;
    expect(before.description).toBe(current);
    expect(before.description).not.toContain(answer);
    expect(before.question).toBe(question);
    expect(JSON.stringify(graphPicture(before.spec))).toBe(JSON.stringify(graphPicture(now.spec)));
    // Both curves have the answer's height in its row, as on the grid, and nothing in the table says so.
    const [x, y] = answer.slice(1, -1).split(", ").map(n => n.replace("-", "−"));
    const { curves, rows } = graphTable(now.spec);
    expect(curves).toEqual(["Line", "Parabola"]);
    expect(rows.map(row => row.x)).toEqual(["−6", "−5", "−4", "−3", "−2", "−1", "0", "1", "2", "3", "4", "5", "6"]);
    expect(rows.find(row => row.x === x)?.heights).toEqual([y, y]);
    expect(rows.filter(({ heights: [line, parabola] }) => line === parabola && /^−?\d+$/.test(line))).toHaveLength(2);
  });

  it("gives each curve's height across the grid, between whole numbers and off the graph too", () => {
    const { curves, rows } = graphTable(spec({ lines: [{ slope: 0.5, intercept: -1 }, { slope: 3, intercept: 0 }] }));
    expect(curves).toEqual(["Line 1", "Line 2"]);
    expect(rows[5]).toEqual({ x: "−1", heights: ["between −2 and −1", "−3"] });
    expect(rows[9]).toEqual({ x: "3", heights: ["between 0 and 1", "off the graph"] });
  });

  it("is a graph's text alternative in full sentences", () => {
    expect(describeGraph(spec({ lines: [{ slope: 2, intercept: 1 }], points: [{ x: -1, y: -1 }, { x: 1, y: 3 }] })))
      .toBe("A line passes through the marked points (-1, -1) and (1, 3).");
    expect(describeGraph(spec({ parabola: { a: 1, h: 0, k: -2 } }))).toBe("A parabola passes through (-1, -1), (1, -1) and (2, 2).");
  });

  it("is none for a graph off the placement window, a point off the grid, or a prompt that is not one", () => {
    expect(describeGraph({ ...spec({ points: [{ x: 1, y: 1 }] }), axes: { ...PLACEMENT_AXES, step: 0.5 } })).toBeNull();
    expect(describeGraph(spec({ points: [{ x: 0.5, y: 1 }] }))).toBeNull();
    expect(describeGraph(spec({ points: [{ x: 6, y: 1 }] }))).toBeNull();
    expect(describeGraph(spec({ parabola: { a: 1, h: 4, k: 4 } }))).toBeNull();
    expect(describeGraph(spec({}))).toBeNull();
    for (const prompt of [
      "y=2x+1, y=-x+4; meet at=□", "What is the slope?", "A line passes through (1, 1) and (1, 3). What is shown?",
      "A line passes through (5, 5) and (-5, -5). What is shown?", "A line passes through (-5, -5) and (5, 5).",
      "A parabola passes through (0, 0), (1, 1) and (2, 2). What is shown?", "A point is marked at (1, 1). A point is marked at (2, 2). What?",
    ]) expect(graphPrompt(prompt), prompt).toBeNull();
  });
});
