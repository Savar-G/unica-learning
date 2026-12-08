import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Raster } from "@/lib/scan-calibration";
import type { DrawingMarkingRegion } from "@/lib/scan-marking-regions";
import { blankPage, drawGridLabel, drawGridStroke, drawLineGrid, fillBox, gridPixel } from "@/lib/scan-synthetic";
import { AXIS_WIDTH, GRID_SIZE, RULE_WIDTH, lineGraphOf, type GridPoint, type LineGraph } from "@/lib/workbook-v2/line-graph";
import { readDrawing, visibleRegion } from "./scan-marking-drawing";

const BOX = { x: 20, y: 20, width: 250, height: 250 };
const ONE = lineGraphOf("line.point-slope", { slope: 1, ordinate: 1 })!; // y = x - 1 on x -3..5, y -4..4
const TWO = lineGraphOf("graph.line-grid", { rising: 0, falling: 0 })!; // ① y = x, ② y = -x on -4..4

type Stroke = readonly [GridPoint, GridPoint];
type PartResultOrNull = "right" | "wrong" | null;
interface Ink { strokes?: readonly Stroke[]; labels?: readonly (readonly [GridPoint, number])[]; grid?: boolean; box?: typeof BOX; paint?: (r: Raster) => void }
function scan(graph: LineGraph, { strokes = [], labels = [], grid = true, box = BOX, paint }: Ink = {}): Raster {
  const r = blankPage(300, 300);
  if (grid) drawLineGrid(r, box, graph);
  for (const [a, b] of strokes) drawGridStroke(r, BOX, graph, a, b);
  for (const [at, digit] of labels) drawGridLabel(r, BOX, graph, at, digit);
  paint?.(r);
  return r;
}
const region = (graph: LineGraph, visible = true): DrawingMarkingRegion => ({ kind: "drawing", id: "drawing", box: BOX, graph, visible });
const said = (text: string | null, state = text === "" ? "blank" : text === null ? "uncertain" : "written", issue: string | null = null) =>
  ({ state, text, issue, verdict: null, reason: null });
const mark = (graph: LineGraph, ink: Ink, text: string | null, read = said(text)) => readDrawing(region(graph), read, text, scan(graph, ink));
const p = (x: number, y: number): GridPoint => ({ x, y });
const fmt = (n: number) => String(Math.round(n * 100) / 100);
const row = (label: number, [a, b]: Stroke, at?: GridPoint) =>
  [label, ...[a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b, ...(at ? [at] : [])].map(q => `${fmt(q.x)},${fmt(q.y)}`)].join(" ");

/** A printed rule photographed dark (a crease, a shadow edge or heavy toner): the rule at `at`, `shift` pixels from its place. */
const darkRule = (graph: LineGraph, vertical: boolean, at: number, grey: number, shift = 0) => (r: Raster) => {
  const c = gridPixel(BOX, graph, vertical ? { x: at, y: graph.bottom } : { x: graph.left, y: at });
  const w = (at === 0 ? AXIS_WIDTH : RULE_WIDTH) * BOX.width / GRID_SIZE;
  if (vertical) fillBox(r, c.x - w / 2 + shift, BOX.y - 1, w, BOX.height + 2, grey);
  else fillBox(r, BOX.x - 1, c.y - w / 2 + shift, BOX.width + 2, w, grey);
};
const both = (...paints: ((r: Raster) => void)[]) => (r: Raster) => paints.forEach(paint => paint(r));

const RIGHT_ONE: Stroke = [p(-2, -3), p(4, 3)];
const RISING: Stroke = [p(-3, -3), p(3, 3)], FALLING: Stroke = [p(-3, 3), p(3, -3)];
const LABEL_1 = p(2, 2.9), LABEL_2 = p(2, -2.9);

describe("a single drawn line", () => {
  it.each([
    ["the key line", { strokes: [RIGHT_ONE] }, row(1, RIGHT_ONE), "right", null],
    ["the key line, read on part of its length", { strokes: [RIGHT_ONE] }, row(1, [p(0, -1), p(2, 1)]), "right", null],
    ["the key line with a few specks of dust", { strokes: [RIGHT_ONE], paint: (r: Raster) => { for (let k = 0; k < 6; k++) fillBox(r, 40 + k * 30, 40, 1, 1); } }, row(1, RIGHT_ONE), "right", null],
    ["a line with the wrong slope", { strokes: [[p(-2, -2), p(4, 4)] as Stroke] }, row(1, [p(-2, -2), p(4, 4)]), "wrong", null],
    ["a line through the point with the opposite slope", { strokes: [[p(-1, 4), p(5, -2)] as Stroke] }, row(1, [p(-1, 4), p(5, -2)]), "wrong", null],
    ["a line with the wrong intercept", { strokes: [[p(-3, -2), p(3, 4)] as Stroke] }, row(1, [p(-3, -2), p(3, 4)]), "wrong", null],
    ["a near miss between the tolerances", { strokes: [[p(-2, -2.58), p(4, 3.42)] as Stroke] }, row(1, [p(-2, -2.58), p(4, 3.42)]), null, "unreadable"],
    ["a claimed line on an empty grid", {}, row(1, RIGHT_ONE), null, "unreadable"],
    ["a claimed line where only half is drawn", { strokes: [[p(-2, -3), p(1, 0)] as Stroke] }, row(1, RIGHT_ONE), null, "unreadable"],
    ["a stroke shorter than two cells", { strokes: [RIGHT_ONE] }, row(1, [p(1, 0), p(2, 1)]), null, "unreadable"],
    ["a crooked reading", { strokes: [RIGHT_ONE] }, "1 -2,-3 1,1 4,3", null, "unreadable"],
    ["two strokes for one line", { strokes: [RIGHT_ONE] }, `${row(1, RIGHT_ONE)}\n${row(2, RIGHT_ONE)}`, null, "unreadable"],
    ["a reading with no label", { strokes: [RIGHT_ONE] }, "-2,-3 1,0 4,3", null, "unreadable"],
    ["a point outside the grid", { strokes: [RIGHT_ONE] }, "1 -2,-3 1,0 9,8", null, "unreadable"],
    ["the key line beside a second stroke", { strokes: [RIGHT_ONE, [p(-3, 3), p(0, 4)] as Stroke] }, row(1, RIGHT_ONE), null, "multiple-marks"],
  ] as const)("%s", (_, ink, text, result, issue) => {
    expect(mark(ONE, ink, text)).toMatchObject({ regionId: "drawing", result, issue, certainty: result ? "certain" : "uncertain" });
  });

  it("is blank only when the reader and the pixels agree that the grid is empty", () => {
    expect(mark(ONE, {}, "")).toMatchObject({ result: "blank", text: "", certainty: "certain" });
    expect(mark(ONE, {}, null, said(null, "blank"))).toMatchObject({ result: "blank" });
    expect(mark(ONE, { strokes: [RIGHT_ONE] }, "")).toMatchObject({ result: null, issue: "unreadable" });
    expect(mark(ONE, { paint: r => fillBox(r, 100, 100, 3, 3) }, "")).toMatchObject({ result: null });
    expect(mark(ONE, { paint: both(darkRule(ONE, false, 1, 60), darkRule(ONE, true, 0, 60)) }, "")).toMatchObject({ result: "blank" });
  });

  it("refuses to decide when the printed grid is not where the contract puts it", () => {
    const shifted = { ...BOX, x: BOX.x + 15, y: BOX.y + 15 };
    for (const ink of [{ grid: false }, { box: shifted }, { paint: (r: Raster) => fillBox(r, BOX.x, BOX.y, BOX.width, BOX.height, 90) },
      { paint: (r: Raster) => fillBox(r, BOX.x, BOX.y, BOX.width, BOX.height, 248) }]) {
      expect(mark(ONE, { strokes: [RIGHT_ONE], ...ink }, row(1, RIGHT_ONE))).toMatchObject({ result: null, issue: "alignment" });
      expect(mark(ONE, ink, "")).toMatchObject({ result: null, issue: "alignment" });
    }
    const small = { ...region(ONE), box: { ...BOX, width: 60, height: 60 } };
    expect(readDrawing(small, said(""), "", scan(ONE))).toMatchObject({ result: null, issue: "alignment" });
  });

  it("keeps the reader's issue, a cut-off grid and a missing image unscored", () => {
    const ink = scan(ONE, { strokes: [RIGHT_ONE] }), text = row(1, RIGHT_ONE);
    expect(readDrawing(region(ONE, false), said(text), text, ink)).toMatchObject({ result: null, issue: "cut-off" });
    expect(readDrawing(region(ONE), said(text), text, null)).toMatchObject({ result: null, issue: "read-failed" });
    expect(readDrawing(region(ONE), said(text, "uncertain", "blurry"), text, ink)).toMatchObject({ result: null, issue: "blurry" });
    expect(readDrawing(region(ONE), said(text, "uncertain", "made-up"), text, ink)).toMatchObject({ result: null, issue: "unreadable" });
    expect(readDrawing(region(ONE), { ...said(text), verdict: "solves" }, text, ink)).toMatchObject({ result: null, issue: "unreadable" });
  });
});

describe("printed rules that photograph dark", () => {
  const FLAT = lineGraphOf("line.point-slope", { slope: 0, ordinate: 1 })!; // y = 1 on x -3..5, y -4..4
  const ON_AXIS = lineGraphOf("line.point-slope", { slope: 0, ordinate: 0 })!; // y = 0, the x axis
  const across = (graph: LineGraph, y: number): Stroke => [p(graph.left + 0.5, y), p(graph.left + graph.cells - 0.5, y)];
  const UP_Y_AXIS: Stroke = [p(0, -3.5), p(0, 3.5)];
  it.each([
    ...[60, 100, 120].flatMap(grey => [
      [`a flat line claimed along a rule at grey ${grey} on an empty grid`, FLAT, { paint: darkRule(FLAT, false, 1, grey) }, row(1, across(FLAT, 1)), null, "unreadable"],
      [`a flat line claimed along the x axis at grey ${grey} on an empty grid`, ON_AXIS, { paint: darkRule(ON_AXIS, false, 0, grey) }, row(1, across(ON_AXIS, 0)), null, "unreadable"],
      [`a steep line claimed along the y axis at grey ${grey} on an empty grid`, ONE, { paint: darkRule(ONE, true, 0, grey) }, row(1, UP_Y_AXIS), null, "unreadable"],
    ] as const),
    ["a flat line claimed along a dark rule a pixel off its place", FLAT, { paint: darkRule(FLAT, false, 1, 60, 1) }, row(1, across(FLAT, 1)), null, "unreadable"],
    ["a flat key line drawn on its rule", FLAT, { strokes: [across(FLAT, 1)] }, row(1, across(FLAT, 1)), null, "unreadable"],
    ["a flat key line drawn on the x axis", ON_AXIS, { strokes: [across(ON_AXIS, 0)] }, row(1, across(ON_AXIS, 0)), null, "unreadable"],
    ["a flat key line drawn just beside its rule", FLAT, { strokes: [across(FLAT, 1.15)] }, row(1, across(FLAT, 1.15)), "right", null],
    ["the key line across a dark y axis and a dark rule", ONE, { strokes: [RIGHT_ONE], paint: both(darkRule(ONE, true, 0, 60), darkRule(ONE, false, 1, 60)) }, row(1, RIGHT_ONE), "right", null],
    ["a wrong line across a dark y axis", ONE, { strokes: [[p(-2, -2), p(4, 4)] as Stroke], paint: darkRule(ONE, true, 0, 60) }, row(1, [p(-2, -2), p(4, 4)]), "wrong", null],
  ] as const)("%s", (_, graph, ink, text, result, issue) => {
    expect(mark(graph, ink, text)).toMatchObject({ result, issue });
  });

  it("never takes a dark rule for a missing label", () => {
    const strokes = [RISING, FALLING], labels = [[LABEL_2, 2]] as [GridPoint, number][], text = `${row(1, RISING, LABEL_1)}\n${row(2, FALLING, LABEL_2)}`;
    for (const paint of [darkRule(TWO, false, 3, 60), darkRule(TWO, true, 2, 60), darkRule(TWO, false, 3, 100, -1)]) {
      expect(mark(TWO, { strokes, labels, paint }, text)).toMatchObject({ result: null, issue: "unreadable" });
    }
    expect(mark(TWO, { strokes, labels: [[LABEL_1, 1], [LABEL_2, 2]], paint: darkRule(TWO, false, 3, 60) }, text)).toMatchObject({ result: "right" });
  });
});

describe("two labelled lines", () => {
  const both = { strokes: [RISING, FALLING], labels: [[LABEL_1, 1], [LABEL_2, 2]] as [GridPoint, number][] };
  const read = (one: Stroke, two: Stroke, at1 = LABEL_1, at2 = LABEL_2) => `${row(1, one, at1)}\n${row(2, two, at2)}`;
  it.each([
    ["both lines with their labels", both, read(RISING, FALLING), "right", null],
    // Each line is right for the other key: code cannot tell a swapped pair from a misread label, so the team decides.
    ["the labels in the other order", { ...both, labels: [[LABEL_1, 2], [LABEL_2, 1]] as [GridPoint, number][] }, read(FALLING, RISING, LABEL_2, LABEL_1), null, "unreadable"],
    ["one right line and one wrong line", { strokes: [RISING, [p(-3, 2), p(3, -4)] as Stroke], labels: [[LABEL_1, 1], [p(1, -3), 2]] as [GridPoint, number][] }, read(RISING, [p(-3, 2), p(3, -4)], LABEL_1, p(1, -3)), "wrong", null],
    ["only one line read", both, row(1, RISING, LABEL_1), null, "unreadable"],
    ["one label read twice", both, `${row(1, RISING, LABEL_1)}\n${row(1, FALLING, LABEL_2)}`, null, "unreadable"],
    ["a label with no ink", { strokes: [RISING, FALLING], labels: [[LABEL_1, 1]] as [GridPoint, number][] }, read(RISING, FALLING), null, "unreadable"],
    ["a label nearer the other line", both, read(RISING, FALLING, p(0.3, -0.1)), null, "unreadable"],
    ["a label far from its line", both, read(RISING, FALLING, p(-3, 1)), null, "unreadable"],
    ["a row without the label point", both, `${row(1, RISING)}\n${row(2, FALLING)}`, null, "unreadable"],
    ["the same stroke read as both lines", both, read(RISING, RISING), null, "multiple-marks"],
    ["no lines on an empty grid", {}, read(RISING, FALLING), null, "unreadable"],
  ] as const)("%s", (_, ink, text, result, issue) => {
    expect(mark(TWO, ink, text)).toMatchObject({ result, issue });
  });

  it("keeps the drawing unsure when one line is unsure, even beside a wrong line", () => {
    type Line = readonly [Stroke, GridPoint];
    const first: Record<string, Line> = { right: [RISING, LABEL_1], wrong: [[p(-3, -1.5), p(2, 3.5)], p(0.5, 2.9)], unsure: [[p(-3, -2.58), p(3, 3.42)], p(2, 3.3)] };
    const second: Record<string, Line> = { right: [FALLING, LABEL_2], wrong: [[p(-3, 2), p(3, -4)], p(1, -3)], unsure: [[p(-3, 3.42), p(3, -2.58)], p(2, -2.5)] };
    const expected: Record<string, PartResultOrNull> = {
      "right right": "right", "right wrong": "wrong", "right unsure": null,
      "wrong right": "wrong", "wrong wrong": "wrong", "wrong unsure": null,
      "unsure right": null, "unsure wrong": null, "unsure unsure": null,
    };
    for (const [pair, result] of Object.entries(expected)) {
      const [[one, at1], [two, at2]] = [first[pair.split(" ")[0]], second[pair.split(" ")[1]]];
      expect([pair, mark(TWO, { strokes: [one, two], labels: [[at1, 1], [at2, 2]] }, read(one, two, at1, at2)).result]).toEqual([pair, result]);
    }
  });
});

describe("the drawing check as a property", () => {
  const single = fc.record({
    shape: fc.constantFrom("line.point-slope", "line.intercept", "graph.line-slope", "line.equation"),
    slope: fc.integer({ min: -6, max: 6 }), at: fc.integer({ min: -6, max: 6 }),
    jitter: fc.tuple(fc.double({ min: -0.08, max: 0.08, noNaN: true }), fc.double({ min: -0.08, max: 0.08, noNaN: true })),
  }).map(({ shape, slope, at, jitter }) => ({
    graph: lineGraphOf(shape, shape.startsWith("line.") && shape !== "line.equation" ? { slope, ordinate: at } : { slope, startY: at })!, jitter,
  }));
  /** The key line through its first and last points, extended to near the edge of the grid. */
  const across = (graph: LineGraph, [k0, , k2]: GridPoint[], shift = { x: 0, y: 0 }): Stroke => {
    const inside = (q: GridPoint) => q.x > graph.left + 0.3 && q.x < graph.left + graph.cells - 0.3 && q.y > graph.bottom + 0.3 && q.y < graph.bottom + graph.cells - 0.3;
    const at = (t: number) => ({ x: k0.x + (k2.x - k0.x) * t + shift.x, y: k0.y + (k2.y - k0.y) * t + shift.y });
    let lo = 0, hi = 1;
    while (inside(at(lo - 0.05))) lo -= 0.05;
    while (inside(at(hi + 0.05))) hi += 0.05;
    return [at(lo), at(hi)];
  };

  it("marks every key line right, read within a tenth of a cell, and leaves a flat line on its printed rule to the team", () => {
    fc.assert(fc.property(single, ({ graph, jitter: [ja, jb] }) => {
      const stroke = across(graph, graph.lines[0]), flat = graph.lines[0][0].y === graph.lines[0][2].y;
      const said = row(1, [{ x: stroke[0].x, y: stroke[0].y + ja }, { x: stroke[1].x, y: stroke[1].y + jb }]);
      expect(readDrawing(region(graph), { state: "written", text: said, issue: null, verdict: null, reason: null }, said, scan(graph, { strokes: [stroke] })).result).toBe(flat ? null : "right");
    }), { numRuns: 60, seed: 302 });
  });

  it("never marks a line right when it runs half a cell beside the key points", () => {
    fc.assert(fc.property(single, fc.constantFrom(-1, 1), ({ graph }, side) => {
      const [k0, , k2] = graph.lines[0], length = Math.hypot(k2.x - k0.x, k2.y - k0.y);
      const stroke = across(graph, graph.lines[0], { x: side * 0.5 * (k0.y - k2.y) / length, y: side * 0.5 * (k2.x - k0.x) / length });
      const said = row(1, stroke);
      expect(readDrawing(region(graph), { state: "written", text: said, issue: null, verdict: null, reason: null }, said, scan(graph, { strokes: [stroke] })).result).not.toBe("right");
    }), { numRuns: 60, seed: 302 });
  });

  it("never scores a claimed line on an empty grid, even where printed rules or axes photograph dark", () => {
    const rule = fc.record({ vertical: fc.boolean(), index: fc.integer({ min: 0, max: 8 }), grey: fc.constantFrom(60, 100, 120), shift: fc.constantFrom(-1, 0, 1) });
    const fixed = fc.constantFrom(row(1, RIGHT_ONE), row(1, RISING), `${row(1, RISING, LABEL_1)}\n${row(2, FALLING, LABEL_2)}`);
    fc.assert(fc.property(fc.constantFrom(ONE, TWO), fc.array(rule, { maxLength: 2 }), fc.oneof(fc.string(), fixed, fc.constant("along")), fc.constantFrom("written", "uncertain"),
      (graph, rules, choice, state) => {
        const lines = rules.map(({ vertical, index }) => {
          const at = (vertical ? graph.left : graph.bottom) + index, q = (t: number) => vertical ? p(at, graph.bottom + t) : p(graph.left + t, at);
          return { stroke: [q(0.5), q(graph.cells - 0.5)] as Stroke, label: q(graph.cells / 2 + 1.3) };
        });
        // A claim along the dark rules, with each label on a dark rule too.
        const along = lines.length >= graph.lines.length
          ? graph.lines.map((_, i) => row(i + 1, lines[i].stroke, graph.lines.length === 2 ? lines[1 - i].label : undefined)).join("\n") : row(1, RIGHT_ONE);
        const said = choice === "along" ? along : choice;
        const paint = both(...rules.map(({ vertical, index, grey, shift }) => darkRule(graph, vertical, (vertical ? graph.left : graph.bottom) + index, grey, shift)));
        expect(readDrawing(region(graph), { state, text: said, issue: null, verdict: null, reason: null }, said, scan(graph, { paint })).result).toBeNull();
      }), { numRuns: 200, seed: 302 });
  });
});

it("reads only a grid that is wholly in the photo, and every other region as before", () => {
  expect([visibleRegion({ kind: "box" }), visibleRegion({ kind: "drawing", visible: true }), visibleRegion({ kind: "drawing", visible: false }), visibleRegion({ kind: "drawing" })])
    .toEqual([true, true, false, false]);
});
