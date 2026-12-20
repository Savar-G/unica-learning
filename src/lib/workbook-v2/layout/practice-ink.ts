import { geometryWorksheetDiagram } from "../shapes/geometry-worksheet";
import { isoscelesHeightDiagram } from "../shapes/triangle-side-tests";
import { printedLineInk } from "./printed-line";
import { faceTokenText, type BookItem, type Ink, type Rect } from "../contract";
import { PLACEMENT_AXES } from "../graph-spec";
import { lineGraphAxes, lineGraphOf } from "../line-graph";
import { solidDistanceDiagram } from "../shapes/solid-distance";
import { triangleLengthDiagram } from "../shapes/triangle-lengths";
import { parabolaGrid, parabolaGridAxes } from "../shapes/parabola-grid";
import { PRINTED_ROLES as ROLE } from "../type-roles";
import { coordinateGridInk } from "./graph-ink";
import { diagramInk } from "./length-diagram";

export const WORKSHEET_DIAGRAM_TEMPLATE = "mixed-worksheet-diagram-1x2";
export const SIDE_GRAPH_WIDTH = 176;
export const SIDE_GRAPH_FIELDS_TEMPLATE = "mixed-side-graph-fields-1x2";
export const MIXED_GRAPH_FIELDS_TEMPLATE = "mixed-graph-fields-1x2";
export const GRID_FIELDS_PRACTICE = "box-only-graph-fields-1x2";
export const GRID_EXTRA_FIELDS_PRACTICE = "box-only-graph-fields-1x1";
export const GRID_PRACTICE = "box-only-graphs-1x3";
export const NUMBER_LINE_PRACTICE = "paired-number-lines-1x5";
export const GEOMETRY_PRACTICE = "labelled-geometry-1x3";

type PracticeItem = Pick<BookItem, "face" | "answer"> & Partial<Pick<BookItem, "shape" | "question">>;

const rangeAnswerKinds = new Set<string>(["linear-inequality", "exact-range"]);

function pairedNumberLine(rect: Rect, { face, answer }: PracticeItem, fitNumberLine: boolean): Ink[] | null {
  const [part] = answer.parts;
  if (face.kind !== "equation" || answer.parts.length !== 1 || !rangeAnswerKinds.has(part.kind) || !/[=<>≤≥]/.test(part.value)) return null;
  const prompt = face.tokens.map(token => "blank" in token ? "" : faceTokenText(token)).join("");
  if ((prompt.match(/<=|>=|[<>≤≥]/g)?.length ?? 0) !== 2) return null;
  const range = fitNumberLine ? /^([−-]?\d+)\s*[<>≤≥]=?\s*[a-z]\s*[<>≤≥]=?\s*([−-]?\d+)$/i.exec(part.value) : null;
  const endpoints = range?.slice(1).map(value => Number(value.replace("−", "-")));
  const { min, max } = face.numberLine ?? (endpoints
    ? { min: Math.min(...endpoints) - 2, max: Math.max(...endpoints) + 2 } : { min: -6, max: 6 });
  const span = max - min;
  if (![min, max].every(n => Number.isSafeInteger(n) && Math.abs(n) <= 99) || span < 2 || span > 16) return null;
  const { x, y } = rect;
  const width = 340;
  const step = (width - 24) / span;
  const ink: Ink[] = [
    { kind: "text", rect: { x, y: y + 1, w: width, h: 16 }, role: ROLE.graphPrompt, text: "Show the overlap. Write the result in the box.", align: "left" },
    { kind: "fill", rect: { x, y: y + 31, w: width, h: 1 }, color: "graph-grey" },
  ];
  for (let n = min; n <= max; n++) {
    const tick = x + 12 + (n - min) * step;
    const label = { rect: { x: tick - 10, y: y + 38, w: 20, h: 11 }, role: ROLE.graphNumber, align: "center" as const };
    ink.push(
      { kind: "fill", rect: { x: tick - 0.5, y: y + 27, w: 1, h: 9 }, color: "graph-grey" },
      n < 0 ? { ...label, kind: "math", notation: { kind: "row", items: [
        { kind: "sign", sign: "−" }, { kind: "num", text: String(-n) },
      ] } } : { ...label, kind: "text", text: String(n) },
    );
  }
  return ink;
}

export function practiceKind(template: string) {
  if (template.replace(/^example-/, "") === WORKSHEET_DIAGRAM_TEMPLATE) return "worksheet-diagram";
  if (template.replace(/^example-/, "") === SIDE_GRAPH_FIELDS_TEMPLATE) return "side-grid";
  if (template === MIXED_GRAPH_FIELDS_TEMPLATE) return "fields-grid";
  const kind = template.replace(/^example-/, "").replace(/-(?:compact|short)-answer$/, "");
  if (kind === GRID_PRACTICE || kind === GRID_FIELDS_PRACTICE || kind === GRID_EXTRA_FIELDS_PRACTICE) return "grid";
  if (kind === NUMBER_LINE_PRACTICE) return "number-line";
  return kind === GEOMETRY_PRACTICE ? "geometry" : null;
}

export function practiceInk(kind: NonNullable<ReturnType<typeof practiceKind>>, rect: Rect, item: PracticeItem, fitNumberLine = false): Ink[] | null {
  if (kind === "fields-grid" && item.face.kind !== "fields" && item.shape !== "graph.vertex-form") return null;
  if (kind === "side-grid" && item.face.kind !== "fields") return null;
  if (kind === "number-line") return pairedNumberLine(rect, item, fitNumberLine);
  if (kind === "worksheet-diagram") {
    const worksheet = geometryWorksheetDiagram(item.shape, item.question);
    if (worksheet) return diagramInk(rect, worksheet);
    if (rect.w < 280) return null;
  }
  if (kind === "geometry" || kind === "worksheet-diagram") {
    const diagram = isoscelesHeightDiagram(item.shape, item.question) ?? triangleLengthDiagram(item.shape, item.question) ?? solidDistanceDiagram(item.shape, item.question);
    return diagram && diagramInk(rect, diagram);
  }
  if (item.face.kind === "fields" && item.face.graphing === false) return null;
  if (item.face.kind === "fields" && item.face.lineReading) return printedLineInk(rect, item.face.lineReading);
  const line = lineGraphOf(item.shape ?? "", item.question);
  const axes = item.shape === "parabola.crossings" || item.shape === "parabola.details" ? {
    x: { min: -11, max: 11 }, y: { min: -11, max: 11 }, step: 1,
  } : item.shape === parabolaGrid.id ? parabolaGridAxes(item.question) : line && lineGraphAxes(line);
  return [
    ...coordinateGridInk(rect, axes ?? PLACEMENT_AXES),
    ...(kind !== "side-grid" ? [{ kind: "text", rect: { x: rect.x + 176, y: rect.y + 18, w: 200, h: 16 }, role: ROLE.graphPrompt,
      text: "Draw your graph on the grid.", align: "left" } as const] : []),
  ];
}
