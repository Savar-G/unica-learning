import { levelNinePrintedInk } from "./level-nine-style";
import type { FieldsFace, Ink, Rect, Region } from "../contract";
import { PLACEMENT_AXES } from "../graph-spec";
import { canonicalJson } from "../hash";
import { gridRect } from "../line-graph";
import { diagramInk } from "./length-diagram";
import { coordinateGridInk } from "./graph-ink";

type Points = NonNullable<FieldsFace["lineReading"]>;
const MARKER_SIZE = 5;
const EPSILON = 0.001;

function plot(grid: Rect, [x, y]: readonly [number, number]) {
  const axes = PLACEMENT_AXES;
  return [
    grid.x + (x - axes.x.min) * grid.w / (axes.x.max - axes.x.min),
    grid.y + (axes.y.max - y) * grid.h / (axes.y.max - axes.y.min),
  ] as const;
}

export function printedLineInk(area: Rect, points: Points): Ink[] {
  const grid = gridRect(area);
  const [a, b] = points.map(point => plot(grid, point));
  return [
    ...coordinateGridInk(area, PLACEMENT_AXES),
    ...diagramInk({ x: 0, y: 0, w: area.w, h: area.h }, { segments: [[a, b]], labels: [] }),
    ...[a, b].map(([x, y]): Ink => ({
      kind: "fill", color: "black",
      rect: { x: x - MARKER_SIZE / 2, y: y - MARKER_SIZE / 2, w: MARKER_SIZE, h: MARKER_SIZE },
    })),
  ];
}

export function readPrintedLine(region: Region | undefined): string | null {
  if (!region) return null;
  const grid = gridRect(region.rect);
  const markers = region.ink.flatMap(mark => mark.kind === "fill" && mark.color === "black" && mark.rect.w === MARKER_SIZE && mark.rect.h === MARKER_SIZE ? [mark.rect] : []);
  if (markers.length !== 2) return null;
  const axes = PLACEMENT_AXES;
  const at = ([x, y]: readonly [number, number]) => {
    const horizontal = (x - grid.x) * (axes.x.max - axes.x.min) / grid.w + axes.x.min;
    const vertical = axes.y.max - (y - grid.y) * (axes.y.max - axes.y.min) / grid.h;
    const point = [Math.round(horizontal), Math.round(vertical)] as const;
    return Math.abs(horizontal - point[0]) <= EPSILON && Math.abs(vertical - point[1]) <= EPSILON ? point : null;
  };
  const [left, right] = markers.map(({ x, y }) => at([x + MARKER_SIZE / 2, y + MARKER_SIZE / 2]));
  if (!left || !right || left[0] >= right[0]) return null;
  const expected = printedLineInk(region.rect, [left, right]);
  const printed = canonicalJson(region.ink);
  if (printed !== canonicalJson(expected) && printed !== canonicalJson(expected.map(levelNinePrintedInk))) return null;
  return `(${left[0]}, ${left[1]}) to (${right[0]}, ${right[1]})`;
}
