import { describe, expect, it } from "vitest";
import { IMAGE, printedRegions } from "./contract-writer";
import { readV2Region, v2MarkedParts } from "@/lib/scan-marking-v2";
import { v2MarkingRegions } from "@/lib/scan-marking-regions";
import { printedPixels } from "@/lib/workbook-print-layout";
import { checkPage } from "../workbook-v2/checks/page-rules";
import { overlaps } from "../workbook-v2/checks/rects";
import { questionRows } from "../workbook-v2/checks/printed-answers";
import { PAPER, type Answer, type BookItem, type EquationFace, type PageModel, type Rect } from "../workbook-v2/contract";
import { GRID_SIZE, LINE_GRAPH_TEMPLATE } from "../workbook-v2/line-graph";
import { SHAPES } from "../workbook-v2/shapes";
import { expressionFace } from "../workbook-v2/shapes/fraction";
import { parabolaGrid } from "../workbook-v2/shapes/parabola-grid";
import { solidAnswerFromDiagram, solidDistance, solidRadicalDistance } from "../workbook-v2/shapes/solid-distance";
import { rightTriangle, specialTriangle, triangleAnswerFromDiagram, triangleDistance } from "../workbook-v2/shapes/triangle-lengths";
import { goodPages } from "../workbook-v2/testing/sample";
import { itemRegions } from "../workbook-v2/layout/build-pages";
import { GEOMETRY_PRACTICE, GRID_FIELDS_PRACTICE, GRID_PRACTICE, NUMBER_LINE_PRACTICE } from "../workbook-v2/layout/practice-ink";
import { TEMPLATES } from "../workbook-v2/layout/templates";

const baseItem = { id: "synthetic", number: 1, side: "front", sheetId: "s", rowId: "r", shapeVersion: 1, steps: [], difficulty: 1 } as const;
const input = (shape: string, question: unknown, face: EquationFace, answer: Answer): BookItem =>
  ({ ...baseItem, steps: [], shape, question, face, answer });

function pageOf(template: string, item: BookItem, side: "front" | "back" = "front", fitNumberLine = false): PageModel {
  const original = goodPages().find(page => page.side === side)!;
  const place = TEMPLATES.get(template)!.sides[side].places[0];
  Object.assign(item, { id: original.id + "/1", sheetId: original.sheetId, side });
  return { ...original, template, size: PAPER, regions: [
    ...original.regions.filter(r => r.item === null),
    ...itemRegions(place, item, part => original.id + "/" + part, true, undefined, fitNumberLine),
  ] };
}

function pixels(rect: Rect) {
  const { x, y, width, height } = printedPixels(rect, PAPER, IMAGE);
  return { x, y, w: width, h: height };
}

describe("workbook drawing practice", () => {
  it.each(["front", "back"] as const)("leaves graph ink outside the marking crop on the %s", side => {
    const question = { linear: -2, constant: -1 };
    const item = input(parabolaGrid.id, question, parabolaGrid.face(question) as EquationFace, parabolaGrid.answer(question));
    const page = pageOf(GRID_PRACTICE, item, side);
    const grid = page.regions.find(r => r.role === "graph")!;
    const boxes = printedRegions(page, item, IMAGE);
    expect(boxes.map(box => box.id)).toEqual(["answer"]);
    const pixelReach = boxes[0].reach!;
    const reach = { x: pixelReach.x, y: pixelReach.y, w: pixelReach.width, h: pixelReach.height };
    expect(grid.ink.every(mark => !overlaps(pixels(mark.rect), reach))).toBe(true);
    for (const marks of [[], [{ ...grid.rect, w: GRID_SIZE, h: 2 }], [grid.rect]]) {
      expect(marks.filter(mark => overlaps(pixels(mark), reach))).toEqual([]);
      const regions = v2MarkingRegions({ package: null, regions: boxes, v2: { itemId: item.id, sheetId: item.sheetId, attempt: 1, snapshotId: "s", parts: item.answer.parts } });
      expect(regions.map(region => region.kind)).toEqual(["v2-answer"]);
      const region = regions[0];
      if (region.kind !== "v2-answer") throw new Error("expected an answer crop");
      for (const [text, result] of [["(1, -2)", "right"], ["(1, 2)", "wrong"], ["", "blank"]]) {
        const reading = readV2Region(region, { state: text ? "written" : "blank", issue: null }, text, null);
        expect(v2MarkedParts(item.answer.parts, [reading]).result).toBe(result);
      }
    }
    const moved = { ...page, regions: page.regions.map(r => r === grid ? { ...r, rect: page.regions.find(part => part.role === "reach")!.rect } : r) };
    expect(() => printedRegions(moved, item, IMAGE)).toThrow("overlaps");
  });

  it("emits each labelled response separately on the multi-box grid", () => {
    const item: BookItem = {
      ...baseItem, steps: [], shape: "graph.synthetic", question: {},
      face: { kind: "fields", prompt: "Draw the line y = x + 1.", rows: [
        { label: "Slope", blank: "slope" }, { label: "y-intercept", blank: "intercept" },
      ] },
      answer: { parts: [
        { name: "slope", kind: "whole-number", value: "1" },
        { name: "intercept", kind: "whole-number", value: "1" },
      ] },
    };
    const page = pageOf(GRID_FIELDS_PRACTICE, item);
    expect(printedRegions(page, item, IMAGE).map(region => region.id)).toEqual(["slope", "intercept"]);
    expect(checkPage(page, [item]).filter(problem => /graph|reach|question 1/.test(problem))).toEqual([]);
  });

  it("retains the legacy drawing capture and directions", () => {
    const shape = SHAPES.get("line.point-slope")!;
    const question = { slope: 1, ordinate: 1 };
    const item = input(shape.id, question, shape.face(question) as EquationFace, shape.answer(question));
    const page = pageOf(LINE_GRAPH_TEMPLATE, item);
    expect(printedRegions(page, item, IMAGE).at(-1)?.kind).toBe("drawing");
    expect(page.regions.find(r => r.role === "graph")?.ink).toContainEqual(expect.objectContaining({ text: "Draw the line on the grid." }));
  });

  it.each([
    ["-2 < x ≤ 4", "-2<x<=4", true],
    ["x > -2, x > 1", "x>1", true],
    ["2x > 4", "x>2", false],
    ["x < 0, x > 1", "no solution", false],
    ["x < 3, x > 0", "1, 2", false],
  ] as const)("prints a number line only for paired range work (%s)", (prompt, value, show) => {
    const item = input("inequality.synthetic", {}, expressionFace(prompt) as EquationFace,
      { parts: [{ name: "answer", kind: "linear-inequality", value }] });
    const page = pageOf(NUMBER_LINE_PRACTICE, item);
    expect(page.regions.some(r => r.role === "graph")).toBe(show);
    expect(printedRegions(page, item, IMAGE).map(r => r.id)).toEqual(["answer"]);
    expect(pageOf("expressions-1x10", item).regions.some(r => r.role === "graph")).toBe(false);
    if (show) {
      const graph = page.regions.find(r => r.role === "graph")!;
      expect(graph.ink.filter(ink => ink.kind === "fill")).toHaveLength(14);
      expect(graph.ink).toContainEqual(expect.objectContaining({
        kind: "math", notation: { kind: "row", items: [{ kind: "sign", sign: "−" }, { kind: "num", text: "6" }] },
      }));
      expect(page.regions.filter(r => r.role === "reach" || r.role === "answer").every(r => !overlaps(r.rect, graph.rect))).toBe(true);
    }
  });

  it("fits the Level 9 axis to both bounds and keeps the same marked box", () => {
    const item = input("inequality.synthetic", {}, expressionFace("0 ≤ x < 9") as EquationFace,
      { parts: [{ name: "answer", kind: "linear-inequality", value: "0<=x<9" }] });
    const page = pageOf(NUMBER_LINE_PRACTICE, item, "front", true);
    const graph = page.regions.find(r => r.role === "graph")!;
    expect(graph.ink.filter(mark => mark.kind === "fill")).toHaveLength(15);
    expect(graph.ink).toContainEqual(expect.objectContaining({ text: "11" }));
    expect(printedRegions(page, item, IMAGE).map(region => region.id)).toEqual(["answer"]);
  });

  it("supports the Phase 1 exact range key without adopting its reader", () => {
    const face = expressionFace("x ≥ 1/2, x ≤ 1/2") as EquationFace;
    const kind = "exact-range" as Answer["parts"][number]["kind"];
    const item = input("inequality.synthetic", {}, face, { parts: [{ name: "answer", kind, value: "x=1/2" }] });
    expect(pageOf(NUMBER_LINE_PRACTICE, item).regions.some(r => r.role === "graph")).toBe(true);
    item.answer.parts[0].value = "empty set";
    expect(pageOf(NUMBER_LINE_PRACTICE, item).regions.some(r => r.role === "graph")).toBe(false);
  });

  it.each([
    [specialTriangle, { mode: "short-leg", scale: 4 }, "4"],
    [specialTriangle, { mode: "long-leg", scale: 3 }, "3sqrt(3)"],
    [rightTriangle, { mode: "leg", scale: 2 }, "24"],
    [rightTriangle, { mode: "similar", scale: 2 }, "15"],
    [rightTriangle, { mode: "joined-45s", scale: 3 }, "6"],
    [rightTriangle, { mode: "isosceles", scale: 7 }, "7sqrt(2)"],
    [triangleDistance, { mode: "radical-legs", scale: 8 }, "16sqrt(3)"],
    [triangleDistance, { mode: "perpendicular", scale: 2 }, "26"],
    [triangleDistance, { mode: "extended", scale: 2 }, "10"],
    [solidDistance, { mode: "face", scale: 2 }, "10"],
    [solidDistance, { mode: "space", scale: 2 }, "26"],
    [solidDistance, { mode: "height", scale: 6 }, "72"],
    [solidDistance, { mode: "slant", scale: 2 }, "10"],
    [solidDistance, { mode: "altitude", scale: 2 }, "8"],
    [solidRadicalDistance, { mode: "space", scale: 2 }, "10sqrt(2)"],
    [solidRadicalDistance, { mode: "slant", scale: 1 }, "sqrt(41)"],
  ] as const)("independently reads $0.id $1.mode", (fixture, question, value) => {
    const shape = SHAPES.get(fixture.id)!;
    const item = { ...input(shape.id, question, shape.face(question) as EquationFace, shape.answer(question)), steps: shape.steps(question) };
    const page = pageOf(GEOMETRY_PRACTICE, item);
    const diagram = page.regions.find(r => r.role === "graph")!;
    const read = shape.id === solidDistance.id || shape.id === solidRadicalDistance.id
      ? solidAnswerFromDiagram(diagram.ink, shape.id === solidDistance.id ? "whole-number" : "simplest-radical")
      : triangleAnswerFromDiagram(shape.id, diagram.ink);
    expect(read?.parts[0].value, shape.id + " " + question.mode).toBe(value);
    expect(shape.solveAgain(questionRows(page.regions, item.face))?.answer).toEqual(read);
    const problems = checkPage(page, [item]).filter(problem => /graph-1|diagram labels|overlapping a response/.test(problem));
    expect(problems).toEqual([]);
  });
});
