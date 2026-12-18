import type { Raster } from "@/lib/scan-calibration";
import type { DrawingMarkingRegion } from "@/lib/scan-marking-regions";
import { MODEL_READING_ISSUES, type ReadingIssue, type RegionReading } from "@/lib/scan-observation";
import { AXIS_WIDTH, DRAWING_REGION, GRID_SIZE, RULE_WIDTH, type GridPoint } from "@/lib/workbook-v2/line-graph";

export type DrawingRaster = Raster;

const INK = 0.17, RIGHT = 0.24, WRONG = 0.45;
const RULE_JITTER = 1.5;
type Seen = "ink" | "clear" | "hidden";
const coordinate = /^-?\d{1,2}(?:\.\d{1,2})?,-?\d{1,2}(?:\.\d{1,2})?$/;
interface Trace { a: GridPoint; b: GridPoint; label?: GridPoint }
const distance = (a: GridPoint, b: GridPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const along = (a: GridPoint, b: GridPoint, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const offset = (a: GridPoint, b: GridPoint, p: GridPoint) => Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / distance(a, b);
const position = (a: GridPoint, b: GridPoint, p: GridPoint) =>
  ((b.x - a.x) * (p.x - a.x) + (b.y - a.y) * (p.y - a.y)) / distance(a, b) ** 2;

export const rasterIssue = (regions: readonly RegionReading[]) => regions.some(r => r.regionId === DRAWING_REGION && (r.issue === "alignment" || r.issue === "read-failed"));

export const visibleRegion = (region: { kind: string; visible?: boolean }) => region.kind !== DRAWING_REGION || region.visible === true;

function transcribedLines(text: string, { graph }: DrawingMarkingRegion): Trace[] | null {
  const found = new Map<number, Trace>();
  const rows = text.trim().split(/\r?\n/);
  if (rows.length !== graph.lines.length) return null;
  for (const row of rows) {
    const [label, ...coords] = row.trim().split(/\s+/);
    const index = label === "1" ? 0 : label === "2" ? 1 : -1;
    if (index < 0 || index >= graph.lines.length || found.has(index) || coords.length !== graph.lines.length + 2 ||
        !coords.every(p => coordinate.test(p))) return null;
    const points = coords.map(p => {
      const [x, y] = p.split(",").map(Number);
      return { x, y };
    });
    if (points.some(({ x, y }) => x < graph.left || x > graph.left + graph.cells || y < graph.bottom || y > graph.bottom + graph.cells)) return null;
    const [a, middle, b, at] = points;
    if (distance(a, b) < 1.8 || offset(a, b, middle) > 0.2 || position(a, b, middle) < 0.15 || position(a, b, middle) > 0.85) return null;
    found.set(index, { a, b, label: at });
  }
  return graph.lines.map((_, index) => found.get(index)!);
}

function gridImage(raster: Raster, { box, graph }: DrawingMarkingRegion) {
  const { x, y, width, height } = box;
  if (raster.channels !== 1 || x < 1 || y < 1 || x + width >= raster.width || y + height >= raster.height || Math.abs(width - height) > 1 || width / graph.cells < 9) return null;
  const step = width / graph.cells, top = graph.bottom + graph.cells;
  const pixel = (u: number, v: number) => raster.data[Math.round(v) * raster.width + Math.round(u)];
  const toPixel = (p: GridPoint) => ({ x: x + (p.x - graph.left) * step, y: y + (top - p.y) * height / graph.cells });
  const perPoint = width / GRID_SIZE, rowStep = height / graph.cells;
  const onRule = (d: number, axis: boolean) => Math.abs(d) <= (axis ? AXIS_WIDTH : RULE_WIDTH) * perPoint / 2 + RULE_JITTER;
  const printed = (u: number, v: number) => {
    const i = Math.round((u - x) / step), j = Math.round((v - y) / rowStep);
    return onRule(u - x - i * step, graph.left + i === 0) || onRule(v - y - j * rowStep, top - j === 0);
  };
  const dark: GridPoint[] = [];
  for (let v = Math.ceil(y); v < y + height; v++) for (let u = Math.ceil(x); u < x + width; u++) {
    if (pixel(u, v) < 128 && !printed(u, v)) dark.push({ x: (u - x) / step + graph.left, y: top - (v - y) * graph.cells / height });
  }
  let missingCols = 0, missingRows = 0;
  for (let i = 1; i < graph.cells; i++) {
    const u = x + i * step, v = y + i * height / graph.cells;
    const ruleSeen = (vertical: boolean) => [0.19, 0.51, 0.83].some(f => {
      const cell = (Math.floor(graph.cells * f) + 0.5) / graph.cells;
      const col = x + width * cell, row = y + height * cell;
      const rule = vertical ? Math.min(pixel(u - 1, row), pixel(u, row), pixel(u + 1, row)) : Math.min(pixel(col, v - 1), pixel(col, v), pixel(col, v + 1));
      const paper = vertical ? pixel(u + step / 2, row) : pixel(col, v + height / graph.cells / 2);
      return rule >= 140 && rule < 228 && paper >= 188 && paper - rule >= 25;
    });
    if (!ruleSeen(true)) missingCols++;
    if (!ruleSeen(false)) missingRows++;
    if (missingCols > 1 || missingRows > 1) return null;
  }
  const seen = (p: GridPoint): Seen => {
    const at = toPixel(p), radius = step * INK;
    for (let u = Math.ceil(at.x - radius); u <= at.x + radius; u++) for (let v = Math.ceil(at.y - radius); v <= at.y + radius; v++) {
      if (u >= x && u < x + width && v >= y && v < y + height && Math.hypot(u - at.x, v - at.y) <= radius && !printed(u, v) && pixel(u, v) < 128) return "ink";
    }
    return printed(at.x, at.y) ? "hidden" : "clear";
  };
  return { dark, seen };
}

function allowedLines({ a, b }: Trace): [GridPoint, GridPoint][] {
  const length = distance(a, b), n = { x: (a.y - b.y) / length, y: (b.x - a.x) / length };
  const moves = [-INK, 0, INK], move = (p: GridPoint, d: number) => ({ x: p.x + n.x * d, y: p.y + n.y * d });
  return moves.flatMap(da => moves.map(db => [move(a, da), move(b, db)] as [GridPoint, GridPoint]));
}

export function readDrawing(region: DrawingMarkingRegion, read: Record<string, unknown>, text: string | null, raster?: DrawingRaster | null): RegionReading {
  const answer = (result: RegionReading["result"], issue: RegionReading["issue"] = null): RegionReading => ({
    regionId: DRAWING_REGION, text: result === "blank" ? "" : text, value: null, certainty: result ? "certain" : "uncertain", result, issue,
  });
  if (!region.visible) return answer(null, "cut-off");
  if (read.issue !== null) return answer(null, typeof read.issue === "string" && (MODEL_READING_ISSUES as readonly string[]).includes(read.issue) ? read.issue as ReadingIssue : "unreadable");
  if (read.verdict !== null || read.reason !== null) return answer(null, "unreadable");
  if (!raster) return answer(null, "read-failed");
  const ink = gridImage(raster, region);
  if (!ink) return answer(null, "alignment");
  if (read.state === "blank" && (read.text === "" || read.text === null) && ink.dark.length < 4) return answer("blank");
  const segments = read.state === "written" && text ? transcribedLines(text, region) : null;
  if (!segments) return answer(null, "unreadable");
  if (segments.length === 2 && segments.every(({ a, b }, i) => [a, b].every(p => offset(segments[1 - i].a, segments[1 - i].b, p) < 0.45))) return answer(null, "multiple-marks");
  for (const { a, b } of segments) {
    const count = Math.ceil(distance(a, b) * 12);
    const visible = Array.from({ length: count + 1 }, (_, i) => ink.seen(along(a, b, i / count))).filter(s => s !== "hidden");
    if (visible.length < (count + 1) / 3 || visible.filter(s => s === "ink").length / visible.length < 0.85 ||
      visible.some((s, i) => s === "clear" && visible[i + 1] === "clear" && visible[i + 2] === "clear")) return answer(null, "unreadable");
  }
  const residual = ink.dark.filter(p => segments.every(({ a, b }) => offset(a, b, p) > 0.25));
  const labels = segments.flatMap(({ label }) => label ?? []);
  if (labels.some((label, i) => {
    const { a, b } = segments[i], other = segments[1 - i], away = offset(a, b, label);
    return away > 1.5 || distance(label, labels[1 - i]) < 0.75 || offset(other.a, other.b, label) - away < 0.3 ||
      residual.filter(p => distance(p, label) < 0.48).length < 5;
  })) return answer(null, "unreadable");
  const offStroke = residual.filter(p => labels.every(label => distance(p, label) >= 0.55)).length;
  if (offStroke > Math.max(20, ink.dark.length * 0.18)) return answer(null, "multiple-marks");
  const check = (trace: Trace, key: GridPoint[]) => {
    const { a, b } = trace;
    if (allowedLines(trace).every(([p, q]) => key.some(k => offset(p, q, k) >= WRONG))) return "wrong";
    const inked = key.filter(p => position(a, b, p) >= -0.05 && position(a, b, p) <= 1.05 && ink.seen(p) !== "clear").length;
    return key.every(p => offset(a, b, p) <= RIGHT) && inked >= 2 ? "right" : null;
  };
  const keys = region.graph.lines, checks = segments.map((trace, i) => check(trace, keys[i]));
  if (segments.length === 2 && checks.includes("wrong") && segments.every((trace, i) => check(trace, keys[1 - i]) === "right")) return answer(null, "unreadable");
  return checks.includes(null) ? answer(null, "unreadable") : checks.includes("wrong") ? answer("wrong") : answer("right");
}
