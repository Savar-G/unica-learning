import type { Ink, Rect } from "../contract";
import { gridOf, type GraphAxes } from "../graph-spec";
import { AXIS_WIDTH, RULE_WIDTH, gridRect, lineGraphAxes, type LineGraph } from "../line-graph";
import { PRINTED_ROLES as ROLE, type TypeRoleName } from "../type-roles";

export function graphInk(area: Rect, graph: LineGraph): Ink[] {
  const ink = coordinateGridInk(area, lineGraphAxes(graph));
  const { x, y, w } = gridRect(area);
  const label = (rect: Rect, text: string, role: TypeRoleName) =>
    ink.push({ kind: "text", rect, text, role, align: "left" });
  label({ x: x + w + 18, y: y + 12, w: 200, h: 16 }, graph.lines.length === 1 ? "Draw the line on the grid." : "Draw both lines on the grid.", ROLE.graphPrompt);
  if (graph.lines.length === 2) {
    label({ x: x + w + 18, y: y + 34, w: 200, h: 16 }, "Label both lines inside the grid.", ROLE.graphPrompt);
    label({ x: x + w + 18, y: y + 56, w: 200, h: 16 }, "Use ① for the first and ② for the second.", ROLE.graphNote);
  }
  return ink;
}

export function coordinateGridInk(area: Rect, axes: GraphAxes): Ink[] {
  const { x, y, w, h } = gridRect(area);
  const grid = gridOf(axes);
  const cells = grid.x.length - 1;
  const step = w / cells;
  const labelEvery = Math.ceil(22 / step);
  const ink: Ink[] = [];
  const label = (rect: Rect, text: string, role: TypeRoleName, align: "left" | "center" | "right" = "center") =>
    ink.push({ kind: "text", rect, text, role, align });
  const rule = (rect: Rect) => ink.push({ kind: "fill", rect, color: "graph-grey" });
  for (let i = 0; i <= cells; i++) {
    const col = grid.x[i], row = grid.y[cells - i];
    const vx = x + i * step, hy = y + i * step;
    const vw = col === 0 ? AXIS_WIDTH : RULE_WIDTH, hh = row === 0 ? AXIS_WIDTH : RULE_WIDTH;
    rule({ x: vx - vw / 2, y: y - RULE_WIDTH / 2, w: vw, h: h + RULE_WIDTH });
    rule({ x: x - RULE_WIDTH / 2, y: hy - hh / 2, w: w + RULE_WIDTH, h: hh });
    if (col % labelEvery === 0 && i > 0) label({ x: vx - 10, y: y + h + 3, w: 20, h: 11 }, String(col), ROLE.graphNumber);
    if (row % labelEvery === 0) label({ x: x - 27, y: hy - 5.5, w: 22, h: 11 }, String(row), ROLE.graphNumber, "right");
  }
  label({ x: x + w + 12, y: y + h + 3, w: 12, h: 11 }, "x", ROLE.graphNumber);
  label({ x: x + w + 4, y: y - 5, w: 12, h: 11 }, "y", ROLE.graphNumber);
  return ink;
}
