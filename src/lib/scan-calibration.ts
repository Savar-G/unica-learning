import { anchoredFit } from "@/lib/scan-anchors";
import { agreeing, smoothField, type Anchor } from "@/lib/scan-mesh-field";
import { paperChroma, paperEdges, paperEdgeOutlines } from "@/lib/scan-paper-edges";
import { noteScanCode, noteScanMarks, type AnswerPlacement, type CalibrationRefusal, type PageFitDetails, type ScanCalibrationDetails } from "@/lib/scan-calibration-details";
import { diagnoseRetake, diagnoseUnreadablePhoto } from "@/lib/scan-retake-diagnosis";
import { snapPrint } from "@/lib/scan-answer-snap";
import type { QuestionPackage } from "@/lib/question-package";
import { cropRegions } from "@/lib/scan-crop-regions";
import { outlinePhotoCodes, readQr, type FoundQr } from "@/lib/scan-qr-outline";
import { applyTransform, perspectiveTransform, toGrey, warpBox, type Raster, type SheetShape, type Transform } from "@/lib/scan-raster";
import { QR_ZOOM_PASSES } from "@/lib/scan-qr-windows";
import { isScanLayout, scanLayoutPixels } from "@/lib/workbook-print-layout";
import {
  SCAN_MARKS,
  type Box,
  type PagePrintContract,
  type PhotoContract,
  type Point,
  type PrintedRegion,
  type ScanMark,
} from "@/lib/workbook-print-contract";

export { applyTransform, perspectiveTransform, warpBox, type Raster, type SheetShape, type Transform } from "@/lib/scan-raster";

export const CALIBRATION_VERSION = 2;

export interface Calibration {
  version: number;
  revision: string;
  photo: { width: number; height: number };
  marks: Record<ScanMark, Point>;
  transform: Transform;
  quarterTurns: 0 | 1 | 2 | 3;
  pageFit: number;
  bend?: Bend;
  mesh?: Mesh;
  placedBy?: "qr";
  missingMarks?: ScanMark[];
  hiddenMarks?: ScanMark[];
}

export interface Bend { dx: number[]; dy: number[] }

export function bendAt(bend: Bend, page: { width: number; height: number }, x: number, y: number): Point {
  const u = x / page.width - 0.5, v = y / page.height - 0.5, terms = [1, u, v, u * u, u * v, v * v];
  return { x: x + terms.reduce((sum, t, i) => sum + t * bend.dx[i], 0), y: y + terms.reduce((sum, t, i) => sum + t * bend.dy[i], 0) };
}

export interface Mesh { step: number; columns: number; rows: number; dx: number[]; dy: number[] }

export function meshAt(mesh: Mesh, x: number, y: number): Point {
  const fx = Math.max(0, Math.min(mesh.columns - 1.000001, x / mesh.step)), fy = Math.max(0, Math.min(mesh.rows - 1.000001, y / mesh.step));
  const i = Math.floor(fx), j = Math.floor(fy), ax = fx - i, ay = fy - j, at = j * mesh.columns + i, below = at + mesh.columns;
  const lerp = (v: readonly number[]) => (v[at] * (1 - ax) + v[at + 1] * ax) * (1 - ay) + (v[below] * (1 - ax) + v[below + 1] * ax) * ay;
  return { x: x + lerp(mesh.dx), y: y + lerp(mesh.dy) };
}

export function sheetShape(c: { bend?: Bend; mesh?: Mesh }, page: { width: number; height: number }): SheetShape | undefined {
  if (c.mesh) { const mesh = c.mesh; return (x, y) => meshAt(mesh, x, y); }
  if (c.bend) { const bend = c.bend; return (x, y) => bendAt(bend, page, x, y); }
  return undefined;
}

export function photoPoint(c: Pick<Calibration, "transform" | "bend" | "mesh">, page: { width: number; height: number }, p: Point): Point {
  const shape = sheetShape(c, page);
  return applyTransform(c.transform, shape ? shape(p.x, p.y) : p);
}

export type { CalibrationRefusal } from "@/lib/scan-calibration-details";
export type CalibrationResult =
  | { status: "calibrated"; calibration: Calibration; details: ScanCalibrationDetails }
  | { status: "review"; reason: CalibrationRefusal; details: ScanCalibrationDetails }
  | { status: "refused"; reason: CalibrationRefusal; details: ScanCalibrationDetails }
  | { status: "unavailable"; reason: "no-contract" | "other-revision" };

function fitTransform(from: readonly Point[], to: readonly Point[], weights?: readonly number[]): Transform | null {
  if (from.length < 4 || from.length !== to.length) return null;
  const norm = (ps: readonly Point[]) => {
    const cx = ps.reduce((s, p) => s + p.x, 0) / ps.length, cy = ps.reduce((s, p) => s + p.y, 0) / ps.length;
    const d = ps.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / ps.length || 1, k = Math.SQRT2 / d;
    return { k, cx, cy, at: (p: Point) => ({ x: (p.x - cx) * k, y: (p.y - cy) * k }) };
  };
  const nf = norm(from), nt = norm(to);
  const m = Array.from({ length: 8 }, () => new Array(9).fill(0));
  for (let n = 0; n < from.length; n++) {
    const { x, y } = nf.at(from[n]), { x: u, y: v } = nt.at(to[n]), w = weights?.[n] ?? 1;
    for (const [row, rhs] of [[[x, y, 1, 0, 0, 0, -u * x, -u * y], u], [[0, 0, 0, x, y, 1, -v * x, -v * y], v]] as [number[], number][]) {
      for (let i = 0; i < 8; i++) { for (let j = 0; j < 8; j++) m[i][j] += w * row[i] * row[j]; m[i][8] += w * row[i] * rhs; }
    }
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < 8; r++) if (r !== col) { const f = m[r][col] / m[col][col]; for (let c = col; c < 9; c++) m[r][c] -= f * m[col][c]; }
  }
  const h = m.map((row, i) => row[8] / row[i]);
  const H = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  const F = [nf.k, 0, -nf.k * nf.cx, 0, nf.k, -nf.k * nf.cy, 0, 0, 1];
  const Ti = [1 / nt.k, 0, nt.cx, 0, 1 / nt.k, nt.cy, 0, 0, 1];
  const mul = (a: number[], b: number[]) => Array.from({ length: 9 }, (_, i) => { const r = Math.floor(i / 3), c = i % 3; return a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; });
  const out = mul(Ti, mul(H, F));
  if (Math.abs(out[8]) < 1e-12) return null;
  return out.map((v) => v / out[8]) as Transform;
}

function fitLinear(from: readonly Point[], to: readonly Point[], kind: "similarity" | "affine"): Transform | null {
  const k = kind === "similarity" ? 4 : 6;
  if (from.length < k / 2) return null;
  const m = Array.from({ length: k }, () => new Array(k + 1).fill(0));
  const add = (row: number[], rhs: number) => { for (let i = 0; i < k; i++) { for (let j = 0; j < k; j++) m[i][j] += row[i] * row[j]; m[i][k] += row[i] * rhs; } };
  const cx = from.reduce((s, p) => s + p.x, 0) / from.length, cy = from.reduce((s, p) => s + p.y, 0) / from.length;
  for (let n = 0; n < from.length; n++) {
    const x = from[n].x - cx, y = from[n].y - cy;
    if (kind === "similarity") { add([x, -y, 1, 0], to[n].x); add([y, x, 0, 1], to[n].y); }
    else { add([x, y, 1, 0, 0, 0], to[n].x); add([0, 0, 0, x, y, 1], to[n].y); }
  }
  for (let col = 0; col < k; col++) {
    let pivot = col;
    for (let r = col + 1; r < k; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-9) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < k; r++) if (r !== col) { const f = m[r][col] / m[col][col]; for (let c = col; c <= k; c++) m[r][c] -= f * m[col][c]; }
  }
  const h = m.map((row, i) => row[k] / row[i]);
  const [a, b, c, d, e, f] = kind === "similarity" ? [h[0], -h[1], h[2], h[1], h[0], h[3]] : h;
  return [a, b, c - a * cx - b * cy, d, e, f - d * cx - e * cy, 0, 0, 1];
}

function invert(t: Transform): Transform | null {
  const [a, b, c, d, e, f, g, h, i] = t;
  const A = e * i - f * h, B = c * h - b * i, C = b * f - c * e;
  const D = f * g - d * i, E = a * i - c * g, F = c * d - a * f;
  const G = d * h - e * g, H = b * g - a * h, I = a * e - b * d;
  if (Math.abs(a * A + b * D + c * G) < 1e-12) return null;
  return [A, B, C, D, E, F, G, H, I];
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const unit = (a: Point, b: Point): Point => { const d = distance(a, b) || 1; return { x: (b.x - a.x) / d, y: (b.y - a.y) / d }; };
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;

const INK_RATIO = 0.72;

function inkMask(r: Raster): Uint8Array {
  const { width: w, height: h } = r;
  const grey = toGrey(r);
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += grey[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  const radius = Math.max(8, Math.round(Math.max(w, h) / 56));
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius), y1 = Math.min(h, y + radius + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius), x1 = Math.min(w, x + radius + 1);
      const total = sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0];
      const mean = total / ((x1 - x0) * (y1 - y0));
      if (grey[y * w + x] < mean * INK_RATIO) mask[y * w + x] = 1;
    }
  }
  return mask;
}

function summed(mask: Uint8Array, w: number, h: number): Uint32Array {
  const sums = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += mask[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  return sums;
}

interface MarkShape {
  corner: Point;
  tips: [Point, Point];
  arm: number;
}

const DIRECTIONS = Array.from({ length: 16 }, (_, i) => ({ x: Math.cos((i * Math.PI) / 8), y: Math.sin((i * Math.PI) / 8) }));

function readShape(xs: Int32Array, ys: Int32Array, n: number): MarkShape | null {
  const extremes: Point[] = [];
  for (const d of DIRECTIONS) {
    let best = -Infinity, at = 0;
    for (let i = 0; i < n; i++) {
      const v = xs[i] * d.x + ys[i] * d.y;
      if (v > best) { best = v; at = i; }
    }
    extremes.push({ x: xs[at], y: ys[at] });
  }
  let a = extremes[0], b = extremes[0], span = -1;
  for (const p of extremes) for (const q of extremes) {
    const d = distance(p, q);
    if (d > span) { span = d; a = p; b = q; }
  }
  if (span < 4) return null;
  const across = unit(a, b);
  const normal = { x: -across.y, y: across.x };
  let far = -1, corner = a;
  for (let i = 0; i < n; i++) {
    const v = Math.abs((xs[i] - a.x) * normal.x + (ys[i] - a.y) * normal.y);
    if (v > far) { far = v; corner = { x: xs[i], y: ys[i] }; }
  }
  if (far < 0.28 * span) return null;
  const lenA = distance(corner, a), lenB = distance(corner, b);
  if (Math.min(lenA, lenB) / Math.max(lenA, lenB) < 0.6) return null;
  const da = unit(corner, a), db = unit(corner, b);
  if (Math.abs(dot(da, db)) > 0.6) return null;
  const stroke = n / (lenA + lenB);
  if (stroke / Math.max(lenA, lenB) > 0.45) return null;
  const reach = 1.35 * stroke + 1;
  const bins = 10;
  const seenA = new Uint8Array(bins), seenB = new Uint8Array(bins);
  let along = 0;
  for (let i = 0; i < n; i++) {
    const px = xs[i] - corner.x, py = ys[i] - corner.y;
    const sa = px * da.x + py * da.y, sb = px * db.x + py * db.y;
    const onA = sa >= -1.5 && sa <= lenA + 1.5 && Math.abs(px * da.y - py * da.x) <= reach;
    const onB = sb >= -1.5 && sb <= lenB + 1.5 && Math.abs(px * db.y - py * db.x) <= reach;
    if (onA || onB) along++;
    if (onA) seenA[Math.min(bins - 1, Math.max(0, Math.floor((sa / lenA) * bins)))] = 1;
    if (onB) seenB[Math.min(bins - 1, Math.max(0, Math.floor((sb / lenB) * bins)))] = 1;
  }
  if (along / n < 0.96 || seenA.includes(0) || seenB.includes(0)) return null;
  return { corner, tips: [a, b], arm: (lenA + lenB) / 2 };
}

function findShapes(mask: Uint8Array, w: number, h: number): MarkShape[] {
  const largest = Math.max(w, h);
  const minArm = Math.max(5, largest * 0.003), maxArm = largest * 0.1;
  const maxPixels = Math.ceil(2 * maxArm * maxArm * 0.45);
  const seen = new Uint8Array(mask.length);
  const stack = new Int32Array(mask.length);
  const xs = new Int32Array(maxPixels + 1), ys = new Int32Array(maxPixels + 1);
  const shapes: MarkShape[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let top = 0, n = 0, minX = w, maxX = 0, minY = h, maxY = 0;
    stack[top++] = start; seen[start] = 1;
    while (top > 0) {
      const at = stack[--top];
      const x = at % w, y = (at - x) / w;
      if (n <= maxPixels) { xs[n] = x; ys[n] = y; }
      n++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const next = ny * w + nx;
        if (mask[next] && !seen[next]) { seen[next] = 1; stack[top++] = next; }
      }
    }
    const long = Math.max(maxX - minX, maxY - minY) + 1;
    if (long < minArm || long > maxArm * 1.5 || n > maxPixels || n < 8) continue;
    if (n / ((maxX - minX + 1) * (maxY - minY + 1)) > 0.7) continue;
    const shape = readShape(xs, ys, n);
    if (shape && shape.arm >= minArm) shapes.push(shape);
  }
  return shapes;
}

const ARM_ALIGNMENT = Math.cos((15 * Math.PI) / 180);
const MAX_SHAPES = 80;

function markQuads(shapes: readonly MarkShape[], size: { width: number; height: number }): MarkShape[][] {
  const centre = { x: size.width / 2, y: size.height / 2 };
  const kept = [...shapes].sort((a, b) => distance(b.corner, centre) - distance(a.corner, centre)).slice(0, MAX_SHAPES);
  const links = kept.map(() => [[], []] as { to: number; arm: number }[][]);
  for (let i = 0; i < kept.length; i++) for (let j = 0; j < kept.length; j++) {
    if (i === j) continue;
    const a = kept[i], b = kept[j];
    if (distance(a.corner, b.corner) < 3 * Math.max(a.arm, b.arm)) continue;
    const there = unit(a.corner, b.corner), back = { x: -there.x, y: -there.y };
    for (const armA of [0, 1]) for (const armB of [0, 1]) {
      if (dot(unit(a.corner, a.tips[armA]), there) >= ARM_ALIGNMENT && dot(unit(b.corner, b.tips[armB]), back) >= ARM_ALIGNMENT) links[i][armA].push({ to: j, arm: armB });
    }
  }
  const found = new Map<string, MarkShape[]>();
  for (let a = 0; a < kept.length; a++) for (const ab of links[a][0]) {
    for (const bc of links[ab.to][1 - ab.arm]) {
      if (bc.to === a) continue;
      for (const cd of links[bc.to][1 - bc.arm]) {
        if (cd.to === a || cd.to === ab.to) continue;
        if (!links[cd.to][1 - cd.arm].some((da) => da.to === a) || !links[a][1].some((ad) => ad.to === cd.to)) continue;
        const key = [a, ab.to, bc.to, cd.to].sort((x, y) => x - y).join(",");
        if (!found.has(key)) found.set(key, [kept[a], kept[ab.to], kept[bc.to], kept[cd.to]]);
      }
    }
  }
  const area = (q: MarkShape[]) => q.reduce((sum, m, i) => {
    const n = q[(i + 1) % 4].corner;
    return sum + (m.corner.x * n.y - n.x * m.corner.y);
  }, 0) / 2;
  const clockwise = (q: MarkShape[]) => {
    const round = area(q) < 0 ? [...q].reverse() : q;
    const first = round.reduce((best, m, i) => (m.corner.x + m.corner.y < round[best].corner.x + round[best].corner.y ? i : best), 0);
    return round.map((_, i) => round[(first + i) % 4]);
  };
  return [...found.values()].map(clockwise).sort((a, b) => area(b) - area(a)).slice(0, MAX_RECTANGLES);
}

const FIT_CELL = 16;
const FIT_SHIFT = 2;
const CELL_MATCH = 0.6;
const FLAT_SPREAD = 64;
const MIN_PAGE_FIT = 0.975;
const MIN_SIDE_RATIO = 0.45;
const MESH_STEP = 32;
const MESH_MATCH = 0.75;
const MESH_FINE_MATCH = 0.6;
const MESH_READS = [
  [
    { scale: 8, patch: 8, reach: 5, agree: 8, match: MESH_MATCH },
    { scale: 4, patch: 12, reach: 2, agree: 6, match: MESH_MATCH },
    { scale: 1, patch: 32, reach: 3, agree: 2, match: MESH_FINE_MATCH },
    { scale: 1, patch: 24, reach: 2, agree: 2, match: MESH_FINE_MATCH },
    { scale: 1, patch: 16, reach: 2, agree: 2, match: MESH_FINE_MATCH },
  ],
  [
    { scale: 4, patch: 12, reach: 10, agree: 6, match: MESH_MATCH },
    { scale: 1, patch: 32, reach: 3, agree: 2, match: MESH_FINE_MATCH },
    { scale: 1, patch: 24, reach: 2, agree: 2, match: MESH_FINE_MATCH },
    { scale: 1, patch: 16, reach: 2, agree: 2, match: MESH_FINE_MATCH },
  ],
] as const;
const MESH_COARSE = 4;
const MESH_COARSE_PATCH = 12;
const MESH_REACH = 10;
const MESH_AGREE_COARSE = 6;
const MESH_STAY = 0.06;
const MESH_DISTANCE_COST = 0.002;
const MESH_MIN_ANCHORS = 0.4;
const MIN_VISIBLE = 0.6;
const CELL_MIN_INK = 10;
const MAX_RECTANGLES = 12;
const DARK_PRINT = 120;

interface PreparedPrinted { ink: Uint8Array; greySums: Uint32Array; width: number; height: number; source: { width: number; height: number }; qr: FoundQr | null; qrGrid: QrGrid | null }
interface PrintedInk extends Omit<PreparedPrinted, "qr"> { cells: { x: number; y: number }[] }
interface PreparedPhoto { greySums: Uint32Array; shapes: MarkShape[]; quads: MarkShape[][] }

const printedCache = new WeakMap<Raster, PreparedPrinted>();
const photoCache = new WeakMap<Raster, PreparedPhoto>();

function preparedPrinted(printed: Raster): PreparedPrinted {
  const held = printedCache.get(printed);
  if (held) return held;
  const prepared = printedPixels(printed);
  prepared.qr = readQr(printed);
  if (prepared.qr) prepared.qrGrid = printedGrid(printed, prepared.qr);
  printedCache.set(printed, prepared);
  return prepared;
}

function printedPixels(printed: Raster): PreparedPrinted {
  const mask = inkMask(printed), grey = toGrey(printed);
  for (let i = 0; i < mask.length; i++) if (grey[i] >= DARK_PRINT) mask[i] = 0;
  const sums = summed(mask, printed.width, printed.height);
  const width = Math.floor(printed.width / 2), height = Math.floor(printed.height / 2);
  const ink = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (boxMean(sums, printed.width, printed.height, x * 2, y * 2, x * 2 + 2, y * 2 + 2) >= 0.3) ink[y * width + x] = 1;
  }
  return { ink, greySums: summed(grey, printed.width, printed.height), width, height, source: { width: printed.width, height: printed.height }, qr: null, qrGrid: null };
}

function preparedPhoto(photo: Raster): PreparedPhoto {
  const held = photoCache.get(photo);
  if (held) return held;
  const shapes = findShapes(inkMask(photo), photo.width, photo.height);
  const prepared = { greySums: summed(toGrey(photo), photo.width, photo.height), shapes, quads: markQuads(shapes, photo) };
  photoCache.set(photo, prepared);
  return prepared;
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function markPrint(image: { width: number; height: number }, layout?: PagePrintContract["layout"]): Box[] {
  if (layout) return scanLayoutPixels(layout, image).marks;
  const { width, height } = image;
  const w = Math.ceil(width * 0.082), h = Math.ceil(width * 0.05);
  return [0, width - w].flatMap((x) => [0, height - h].map((y) => ({ x, y, width: w, height: h })));
}
function printedInk(prepared: PreparedPrinted, skip: readonly Box[], step = FIT_CELL): PrintedInk {
  const { ink, width, height } = prepared;
  const cells: PrintedInk["cells"] = [];
  for (let y = 0; y + FIT_CELL <= height; y += step) for (let x = 0; x + FIT_CELL <= width; x += step) {
    if (skip.some((b) => overlaps(b, { x: x * 2, y: y * 2, width: FIT_CELL * 2, height: FIT_CELL * 2 }))) continue;
    let n = 0;
    for (let j = 0; j < FIT_CELL; j++) for (let i = 0; i < FIT_CELL; i++) n += ink[(y + j) * width + x + i];
    if (n >= CELL_MIN_INK) cells.push({ x, y });
  }
  return { ...prepared, cells };
}

function boxMean(sums: Uint32Array, w: number, h: number, x0f: number, y0f: number, x1f: number, y1f: number): number {
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(x0f))), x1 = Math.max(x0 + 1, Math.min(w, Math.ceil(x1f)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(y0f))), y1 = Math.max(y0 + 1, Math.min(h, Math.ceil(y1f)));
  return (sums[y1 * (w + 1) + x1] + sums[y0 * (w + 1) + x0] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
}

function fitGrids(printed: Pick<PreparedPrinted, "width" | "height" | "greySums" | "source">, photoSums: Uint32Array, photo: { width: number; height: number }, t: Transform, shape?: SheetShape, perspectiveSampling = false): { a: Float32Array; b: Float32Array } {
  const { width, height, greySums, source } = printed;
  const pageWidth = width * 2, pageHeight = height * 2;
  const scale = (distance(applyTransform(t, { x: 0, y: 0 }), applyTransform(t, { x: pageWidth, y: 0 }))
    + distance(applyTransform(t, { x: 0, y: pageHeight }), applyTransform(t, { x: pageWidth, y: pageHeight }))) / (2 * pageWidth);
  const halfPage = Math.max(1, 0.5 / Math.max(scale, 1e-6));
  const halfPhoto = Math.max(0.5, halfPage * scale);
  const a = new Float32Array(width * height), b = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const py = y * 2 + 1;
    for (let x = 0; x < width; x++) {
      const px = x * 2 + 1, at = shape ? shape(px, py) : { x: px, y: py }, w = t[6] * at.x + t[7] * at.y + t[8];
      const u = (t[0] * at.x + t[1] * at.y + t[2]) / w, v = (t[3] * at.x + t[4] * at.y + t[5]) / w;
      const halfX = perspectiveSampling ? Math.max(1, 0.75 * Math.abs(w) / Math.hypot(t[0] - u * t[6], t[3] - v * t[6])) : halfPage;
      const halfY = perspectiveSampling ? Math.max(1, 0.75 * Math.abs(w) / Math.hypot(t[1] - u * t[7], t[4] - v * t[7])) : halfPage;
      a[y * width + x] = boxMean(greySums, source.width, source.height, px - halfX, py - halfY, px + halfX, py + halfY);
      b[y * width + x] = boxMean(photoSums, photo.width, photo.height, u - halfPhoto, v - halfPhoto, u + halfPhoto, v + halfPhoto);
    }
  }
  return { a, b };
}

type ShapedCell = { x: number; y: number; sumA: number; spreadA: number };

function shapedCells(a: Float32Array, width: number, cells: readonly { x: number; y: number }[]): ShapedCell[] {
  const n = FIT_CELL * FIT_CELL, shaped: ShapedCell[] = [];
  for (const c of cells) {
    let sumA = 0, sumAA = 0;
    for (let j = 0; j < FIT_CELL; j++) for (let i = 0; i < FIT_CELL; i++) { const v = a[(c.y + j) * width + c.x + i]; sumA += v; sumAA += v * v; }
    const spreadA = n * sumAA - sumA * sumA;
    if (spreadA >= n * n * FLAT_SPREAD) shaped.push({ ...c, sumA, spreadA });
  }
  return shaped;
}

// External (Physical optics / laser toner): glossy laser toner on curved coil-bound pages reflects lamp light brighter than matte paper, inverting contrast.
const SHINE_REACH = 8;
const SHINE_LIFT_MIN = 3;
const SHINE_NOISE = 3;
const SHINE_MIN = 3;
const SHINE_ON_PRINT = 0.5;

const shineHistogram = new Uint32Array(256);

function shineFold(b: Float32Array, ink: Uint8Array, width: number, height: number, at: { x0: number; y0: number; x1: number; y1: number }): number | null {
  const x0 = Math.max(0, at.x0 - SHINE_REACH), y0 = Math.max(0, at.y0 - SHINE_REACH);
  const x1 = Math.min(width, at.x1 + SHINE_REACH), y1 = Math.min(height, at.y1 + SHINE_REACH);
  const n = (x1 - x0) * (y1 - y0);
  if (n <= 0) return null;
  shineHistogram.fill(0);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) shineHistogram[Math.max(0, Math.min(255, Math.floor(b[y * width + x])))]++;
  const level = (q: number) => {
    const k = Math.floor((n - 1) * q);
    let seen = 0;
    for (let v = 0; v < 256; v++) { seen += shineHistogram[v]; if (seen > k) return v + 0.5; }
    return 255.5;
  };
  const paper = level(0.5);
  const sigma = Math.min(paper - level(0.25), level(0.75) - paper) / 0.6745;
  const top = paper + Math.max(SHINE_LIFT_MIN, SHINE_NOISE * sigma);
  const nearPrint = (x: number, y: number) => {
    for (let j = Math.max(0, y - FIT_SHIFT); j <= Math.min(height - 1, y + FIT_SHIFT); j++)
      for (let i = Math.max(0, x - FIT_SHIFT); i <= Math.min(width - 1, x + FIT_SHIFT); i++) if (ink[j * width + i]) return true;
    return false;
  };
  let on = 0, lit = 0, onPrint = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (b[y * width + x] <= top) continue;
    lit++;
    if (x >= at.x0 - FIT_SHIFT && x < at.x1 + FIT_SHIFT && y >= at.y0 - FIT_SHIFT && y < at.y1 + FIT_SHIFT) on++;
    if (nearPrint(x, y)) onPrint++;
  }
  return on >= SHINE_MIN && onPrint >= lit * SHINE_ON_PRINT ? paper : null;
}

const folded = (v: number, paper?: number) => (paper === undefined || v <= paper ? v : 2 * paper - v);

function cellMatch(c: ShapedCell, a: Float32Array, b: Float32Array, width: number, height: number, paper?: number): number {
  const n = FIT_CELL * FIT_CELL;
  let best = -1;
  for (let dy = -FIT_SHIFT; dy <= FIT_SHIFT; dy++) for (let dx = -FIT_SHIFT; dx <= FIT_SHIFT; dx++) {
    if (c.y + dy < 0 || c.x + dx < 0 || c.y + dy + FIT_CELL > height || c.x + dx + FIT_CELL > width) continue;
    let sumB = 0, sumBB = 0, sumAB = 0;
    for (let j = 0; j < FIT_CELL; j++) for (let i = 0; i < FIT_CELL; i++) {
      const p = a[(c.y + j) * width + c.x + i], q = folded(b[(c.y + dy + j) * width + c.x + dx + i], paper);
      sumB += q; sumBB += q * q; sumAB += p * q;
    }
    const spreadB = n * sumBB - sumB * sumB;
    const r = spreadB > 0 ? (n * sumAB - c.sumA * sumB) / Math.sqrt(c.spreadA * spreadB) : -1;
    if (r > best) best = r;
  }
  return best;
}

function cellShows(c: ShapedCell, a: Float32Array, b: Float32Array, ink: Uint8Array | null, width: number, height: number): boolean {
  if (cellMatch(c, a, b, width, height) >= CELL_MATCH) return true;
  const paper = ink ? shineFold(b, ink, width, height, { x0: c.x, y0: c.y, x1: c.x + FIT_CELL, y1: c.y + FIT_CELL }) : null;
  return paper !== null && cellMatch(c, a, b, width, height, paper) >= CELL_MATCH;
}

const EDGE = 8;
function visibleCells<C extends { x: number; y: number }>(cells: readonly C[], photo: { width: number; height: number }, t: Transform, shape?: SheetShape): C[] {
  const inside = (gx: number, gy: number) => {
    const p = applyTransform(t, shape ? shape(gx * 2, gy * 2) : { x: gx * 2, y: gy * 2 });
    return p.x >= EDGE && p.y >= EDGE && p.x <= photo.width - EDGE && p.y <= photo.height - EDGE;
  };
  return cells.filter((c) => inside(c.x, c.y) && inside(c.x + FIT_CELL, c.y) && inside(c.x, c.y + FIT_CELL) && inside(c.x + FIT_CELL, c.y + FIT_CELL));
}

type FitEvidence = { mesh?: Mesh; fit?: PageFitDetails };

function pageFit(printed: PrintedInk, photoSums: Uint32Array, photo: { width: number; height: number }, t: Transform, atLeast = MIN_PAGE_FIT, found?: FitEvidence, pins: readonly Pin[] = [], bent = true, perspectiveSampling = false): number {
  const { width, height, cells } = printed;
  if (cells.length === 0) return 0;
  const { a, b } = fitGrids(printed, photoSums, photo, t, undefined, perspectiveSampling);
  const shaped = shapedCells(a, width, cells);
  if (shaped.length === 0) return 0;
  const shine = atLeast === MIN_PAGE_FIT ? printed.ink : null;
  const count = (inView: readonly ShapedCell[], grid: Float32Array) => {
    const allowed = Math.floor(inView.length * (1 - atLeast));
    let missed = 0, examined = 0;
    for (const c of inView) {
      examined++;
      if (!cellShows(c, a, grid, shine, width, height) && ++missed > allowed) break;
    }
    return { missed, allowed, score: 1 - missed / inView.length, examined, visible: inView.length };
  };
  const finish = (measured?: PageFitDetails, mesh?: Mesh) => {
    if (found && measured) {
      const { score, examined, visible } = measured;
      found.fit = { score, examined, visible };
      if (mesh) found.mesh = mesh;
    }
    return measured?.score ?? 0;
  };
  const flatView = visibleCells(shaped, photo, t);
  let best: PageFitDetails | undefined;
  if (flatView.length >= shaped.length * MIN_VISIBLE) {
    const flat = count(flatView, b);
    if (flat.missed <= flat.allowed) return finish(flat);
    best = flat;
  }
  if (atLeast !== MIN_PAGE_FIT || !bent) return finish(best);
  for (const levels of MESH_READS) {
    const mesh = sheetMesh(printed, a, b, shaped, photoSums, photo, t, pins, levels);
    if (!mesh) continue;
    const shape: SheetShape = (x, y) => meshAt(mesh, x, y);
    const view = visibleCells(shaped, photo, t, shape);
    if (view.length < shaped.length * MIN_VISIBLE) continue;
    const fitted = count(view, fitGrids(printed, photoSums, photo, t, shape, perspectiveSampling).b);
    if (fitted.missed <= fitted.allowed) return finish(fitted, mesh);
    if (!best || fitted.score > best.score) best = fitted;
  }
  return finish(best);
}

function shrink(g: Float32Array, w: number, h: number, k: number): { g: Float32Array; w: number; h: number } {
  const W = Math.floor(w / k), H = Math.floor(h / k), out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) s += g[(y * k + j) * w + x * k + i];
    out[y * W + x] = s / (k * k);
  }
  return { g: out, w: W, h: H };
}

function matchPatches(a: Float32Array, b: Float32Array, w: number, h: number, nodes: readonly { i: number; j: number; x: number; y: number }[], size: number, reach: number, scale: number, match = MESH_MATCH): { anchors: Anchor[]; printed: number } {
  const W = w + 1, sums = new Float64Array(W * (h + 1)), squares = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0, rowSq = 0;
    for (let x = 0; x < w; x++) {
      const v = b[y * w + x];
      row += v; rowSq += v * v;
      sums[(y + 1) * W + x + 1] = sums[y * W + x + 1] + row; squares[(y + 1) * W + x + 1] = squares[y * W + x + 1] + rowSq;
    }
  }
  const box = (s: Float64Array, x: number, y: number) => s[(y + size) * W + x + size] - s[y * W + x + size] - s[(y + size) * W + x] + s[y * W + x];
  const n = size * size, anchors: Anchor[] = [];
  let printed = 0;
  const scores = new Float64Array((2 * reach + 1) * (2 * reach + 1));
  for (const node of nodes) {
    if (size > w || size > h) break;
    const x0 = Math.max(0, Math.min(w - size, Math.round(node.x - size / 2))), y0 = Math.max(0, Math.min(h - size, Math.round(node.y - size / 2)));
    let sumA = 0, sumAA = 0;
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) { const v = a[(y0 + j) * w + x0 + i]; sumA += v; sumAA += v * v; }
    const spreadA = n * sumAA - sumA * sumA;
    if (spreadA < n * n * FLAT_SPREAD) continue;
    printed++;
    let best = -Infinity, bx = 0, by = 0;
    scores.fill(-Infinity);
    for (let sy = -reach; sy <= reach; sy++) for (let sx = -reach; sx <= reach; sx++) {
      const x = x0 + sx, y = y0 + sy;
      if (x < 0 || y < 0 || x + size > w || y + size > h) continue;
      const sumB = box(sums, x, y), spreadB = n * box(squares, x, y) - sumB * sumB;
      if (spreadB <= 0) continue;
      let sumAB = 0;
      for (let j = 0; j < size; j++) {
        const ra = (y0 + j) * w + x0, rb = (y + j) * w + x;
        for (let i = 0; i < size; i++) sumAB += a[ra + i] * b[rb + i];
      }
      const r = (n * sumAB - sumA * sumB) / Math.sqrt(spreadA * spreadB);
      scores[(sy + reach) * (2 * reach + 1) + sx + reach] = r;
      if (r > best) best = r;
    }
    if (best < match) continue;
    let chosen = -Infinity;
    for (let sy = -reach; sy <= reach; sy++) for (let sx = -reach; sx <= reach; sx++) {
      const v = scores[(sy + reach) * (2 * reach + 1) + sx + reach] - MESH_DISTANCE_COST * scale * Math.hypot(sx, sy);
      if (v > chosen) { chosen = v; bx = sx; by = sy; }
    }
    if (scores[reach * (2 * reach + 1) + reach] >= best - MESH_STAY) { bx = 0; by = 0; }
    if (scores[(by + reach) * (2 * reach + 1) + bx + reach] < match) continue;
    const at = (sx: number, sy: number) => Math.abs(sx) > reach || Math.abs(sy) > reach ? -Infinity : scores[(sy + reach) * (2 * reach + 1) + sx + reach];
    const part = (l: number, m: number, r: number) => (Number.isFinite(l) && Number.isFinite(r) && l - 2 * m + r < 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * (l - 2 * m + r)))) : 0);
    const c = at(bx, by);
    let xx = 0, xy = 0, yy = 0;
    for (let j = 1; j < size - 1; j++) for (let i = 1; i < size - 1; i++) {
      const o = (y0 + j) * w + x0 + i, gx = a[o + 1] - a[o - 1], gy = a[o + w] - a[o - w];
      xx += gx * gx; xy += gx * gy; yy += gy * gy;
    }
    const strongest = (xx + yy) / 2 + Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
    if (!(strongest > 0)) continue;
    const s: [number, number, number] = [xx / strongest, xy / strongest, yy / strongest];
    anchors.push({ i: node.i, j: node.j, dx: bx + part(at(bx - 1, by), c, at(bx + 1, by)), dy: by + part(at(bx, by - 1), c, at(bx, by + 1)), s });
  }
  return { anchors, printed };
}

interface Pin { x: number; y: number; dx: number; dy: number }
const MESH_PIN = 4;


function sheetMesh(printed: PrintedInk, a: Float32Array, b: Float32Array, shaped: readonly ShapedCell[], photoSums: Uint32Array, photo: { width: number; height: number }, t: Transform, pins: readonly Pin[], levels: (typeof MESH_READS)[number]): Mesh | null {
  const { width, height } = printed;
  const columns = Math.ceil(width / MESH_STEP) + 1, rows = Math.ceil(height / MESH_STEP) + 1;
  const pinned = (residual: (at: number) => Point): Anchor[] => pins.map((p) => {
    const i = Math.max(0, Math.min(columns - 1, Math.round(p.x / 2 / MESH_STEP))), j = Math.max(0, Math.min(rows - 1, Math.round(p.y / 2 / MESH_STEP)));
    const r = residual(j * columns + i);
    return { i, j, dx: p.dx / 2 - r.x, dy: p.dy / 2 - r.y, s: [MESH_PIN, 0, MESH_PIN] };
  });
  const nodes = (k: number) => {
    const out: { i: number; j: number; x: number; y: number }[] = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) out.push({ i, j, x: (i * MESH_STEP) / k, y: (j * MESH_STEP) / k });
    return out;
  };
  const meshOf = (dx: Float64Array, dy: Float64Array): Mesh => ({ step: MESH_STEP * 2, columns, rows, dx: Array.from(dx, (v) => Math.round(v * 20) / 10), dy: Array.from(dy, (v) => Math.round(v * 20) / 10) });
  const dx = new Float64Array(columns * rows), dy = new Float64Array(columns * rows);
  for (const [n, level] of levels.entries()) {
    const mesh = meshOf(dx, dy);
    const seen = n === 0 ? b : fitGrids(printed, photoSums, photo, t, (x, y) => meshAt(mesh, x, y)).b;
    const sa = level.scale === 1 ? { g: a, w: width, h: height } : shrink(a, width, height, level.scale);
    const sb = level.scale === 1 ? { g: seen, w: width, h: height } : shrink(seen, width, height, level.scale);
    const read = matchPatches(sa.g, sb.g, sa.w, sa.h, nodes(level.scale), level.patch, level.reach, level.scale, level.match);
    const kept = agreeing(read.anchors, level.agree / level.scale).map((k) => ({ ...k, dx: k.dx * level.scale, dy: k.dy * level.scale }));
    if (read.printed === 0 || kept.length < read.printed * MESH_MIN_ANCHORS) return null;
    const pinnedHere = pinned((at) => ({ x: dx[at], y: dy[at] }));
    const step = smoothField(columns, rows, [...kept.filter((k) => !pinnedHere.some((p) => p.i === k.i && p.j === k.j)), ...pinnedHere]);
    for (let k = 0; k < dx.length; k++) { dx[k] += step.dx[k]; dy[k] += step.dy[k]; }
  }
  return meshOf(dx, dy);
}

const SAME_PLACE: Transform = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const NEAR_TWIN_FIT = 0.75;
const SPOT_APART = 800;
const READABLE = 64;
const SHEET_MARGIN = 0.12;
const OTHER_PRINT = 0.4;
const MAX_UNCLEAR = 0.2;
const LEAST_CONTRAST = 0.6;
const MIN_SHOWN = 0.5;
const CONTRAST_TILE = FIT_CELL * 4;

export type SheetRefusal = "another-page" | "faint";

export interface SheetCheck {
  verdict: "this-page" | SheetRefusal;
  twins: number;
  spots: number;
  closest: number;
  faint: number;
  unclear: number;
  isolatedFaint?: true;
  suspect?: Box[];
}

function contrastTiles(a: Float32Array, b: Float32Array, width: number, height: number) {
  const cols = Math.ceil(width / CONTRAST_TILE), rows = Math.ceil(height / CONTRAST_TILE);
  const shared = new Float64Array(cols * rows), spread = new Float64Array(cols * rows);
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const x0 = col * CONTRAST_TILE, y0 = row * CONTRAST_TILE, x1 = Math.min(width, x0 + CONTRAST_TILE), y1 = Math.min(height, y0 + CONTRAST_TILE), n = (x1 - x0) * (y1 - y0);
    let sumA = 0, sumAA = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = a[y * width + x]; sumA += v; sumAA += v * v; }
    spread[row * cols + col] = sumAA - (sumA * sumA) / n;
    if (spread[row * cols + col] <= 0) continue;
    let best = 0;
    for (let dy = -FIT_SHIFT; dy <= FIT_SHIFT; dy++) for (let dx = -FIT_SHIFT; dx <= FIT_SHIFT; dx++) {
      if (y0 + dy < 0 || x0 + dx < 0 || y1 + dy > height || x1 + dx > width) continue;
      let sumB = 0, sumAB = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const q = b[(y + dy) * width + x + dx]; sumB += q; sumAB += a[y * width + x] * q; }
      best = Math.max(best, sumAB - (sumA * sumB) / n);
    }
    shared[row * cols + col] = best;
  }
  const page = { shared: shared.reduce((s, v) => s + v, 0), spread: spread.reduce((s, v) => s + v, 0) };
  return (x: number, y: number): number => {
    const col = Math.floor(x / CONTRAST_TILE), row = Math.floor(y / CONTRAST_TILE);
    for (const reach of [1, 2]) {
      let s = 0, v = 0, pixels = 0;
      for (let r = Math.max(0, row - reach); r <= Math.min(rows - 1, row + reach); r++) for (let c = Math.max(0, col - reach); c <= Math.min(cols - 1, col + reach); c++) { s += shared[r * cols + c]; v += spread[r * cols + c]; pixels += CONTRAST_TILE * CONTRAST_TILE; }
      if (v >= pixels * FLAT_SPREAD) return Math.min(1.5, Math.max(0, s / v));
    }
    return page.spread > 0 ? Math.min(1.5, Math.max(0, page.shared / page.spread)) : 0;
  };
}

function cellApart(p: Float32Array, q: Float32Array, width: number, height: number, x: number, y: number): number {
  const n = FIT_CELL * FIT_CELL;
  let best = Infinity;
  for (let dy = -FIT_SHIFT; dy <= FIT_SHIFT; dy++) for (let dx = -FIT_SHIFT; dx <= FIT_SHIFT; dx++) {
    if (y + dy < 0 || x + dx < 0 || y + dy + FIT_CELL > height || x + dx + FIT_CELL > width) continue;
    let sum = 0, squares = 0;
    for (let j = 0; j < FIT_CELL; j++) for (let i = 0; i < FIT_CELL; i++) { const d = p[(y + j) * width + x + i] - q[(y + dy + j) * width + x + dx + i]; sum += d; squares += d * d; }
    best = Math.min(best, squares - (sum * sum) / n);
  }
  return best;
}

function spotsOf(cells: readonly { x: number; y: number; apart: number }[]) {
  const at = new Map(cells.map((c) => [`${c.x},${c.y}`, c]));
  const out: { x: number; y: number; apart: number }[][] = [];
  for (const start of cells) {
    if (!at.delete(`${start.x},${start.y}`)) continue;
    const spot = [start], stack = [start];
    while (stack.length) {
      const c = stack.pop()!;
      for (const dy of [-FIT_CELL, 0, FIT_CELL]) for (const dx of [-FIT_CELL, 0, FIT_CELL]) {
        const key = `${c.x + dx},${c.y + dy}`, next = at.get(key);
        if (next) { at.delete(key); spot.push(next); stack.push(next); }
      }
    }
    out.push(spot);
  }
  return out;
}

function spotContrast(spot: readonly { x: number; y: number }[], p: Float32Array, b: Float32Array, width: number, height: number): number {
  const n = FIT_CELL * FIT_CELL;
  let best = 0;
  for (let dy = -FIT_SHIFT; dy <= FIT_SHIFT; dy++) for (let dx = -FIT_SHIFT; dx <= FIT_SHIFT; dx++) {
    if (spot.some((c) => c.y + dy < 0 || c.x + dx < 0 || c.y + dy + FIT_CELL > height || c.x + dx + FIT_CELL > width)) continue;
    let bp = 0, pp = 0;
    for (const c of spot) {
      let sb = 0, sp = 0, sbp = 0, spp = 0;
      for (let j = 0; j < FIT_CELL; j++) for (let i = 0; i < FIT_CELL; i++) {
        const u = p[(c.y + j) * width + c.x + i], v = b[(c.y + dy + j) * width + c.x + dx + i];
        sb += v; sp += u; sbp += v * u; spp += u * u;
      }
      bp += sbp - (sb * sp) / n; pp += spp - (sp * sp) / n;
    }
    if (pp > 0) best = Math.max(best, bp / pp);
  }
  return Math.min(1.5, best);
}

function spotPrints(spot: readonly { x: number; y: number }[], p: Float32Array, width: number): boolean {
  const n = FIT_CELL * FIT_CELL;
  let spread = 0;
  for (const c of spot) {
    let sum = 0, squares = 0;
    for (let j = 0; j < FIT_CELL; j++) for (let i = 0; i < FIT_CELL; i++) { const v = p[(c.y + j) * width + c.x + i]; sum += v; squares += v * v; }
    spread += squares - (sum * sum) / n;
  }
  return spread >= spot.length * n * SPOT_APART;
}

function spotScore(spot: readonly { x: number; y: number; apart: number }[], p: Float32Array, q: Float32Array, b: Float32Array, width: number, height: number, contrast: number): number {
  const n = FIT_CELL * FIT_CELL;
  let mine = Infinity, theirs = Infinity;
  for (let dy = -FIT_SHIFT; dy <= FIT_SHIFT; dy++) for (let dx = -FIT_SHIFT; dx <= FIT_SHIFT; dx++) {
    if (spot.some((c) => c.y + dy < 0 || c.x + dx < 0 || c.y + dy + FIT_CELL > height || c.x + dx + FIT_CELL > width)) continue;
    let bb = 0, bp = 0, pp = 0, bq = 0, qq = 0;
    for (const c of spot) {
      let sb = 0, sp = 0, sq = 0, sbb = 0, sbp = 0, spp = 0, sbq = 0, sqq = 0;
      for (let j = 0; j < FIT_CELL; j++) for (let i = 0; i < FIT_CELL; i++) {
        const at = (c.y + j) * width + c.x + i, v = b[(c.y + dy + j) * width + c.x + dx + i], u = p[at], w = q[at];
        sb += v; sp += u; sq += w; sbb += v * v; sbp += v * u; spp += u * u; sbq += v * w; sqq += w * w;
      }
      bb += sbb - (sb * sb) / n; bp += sbp - (sb * sp) / n; pp += spp - (sp * sp) / n; bq += sbq - (sb * sq) / n; qq += sqq - (sq * sq) / n;
    }
    const fit = (cross: number, own: number) => { const g = Math.min(contrast, Math.max(contrast * LEAST_CONTRAST, own > 0 ? cross / own : 0)); return bb - 2 * g * cross + g * g * own; };
    mine = Math.min(mine, fit(bp, pp)); theirs = Math.min(theirs, fit(bq, qq));
  }
  const apart = spot.reduce((s, c) => s + c.apart, 0) * contrast * contrast;
  return apart > 0 ? (mine - theirs) / apart : 0;
}

function sheetPrint(self: PreparedPrinted, writing: readonly Box[], layout?: PagePrintContract["layout"]) {
  const qr = self.qr ? [boundsOf(self.qr.corners)] : [];
  const skip = [...writing, ...qr, ...markPrint(self.source, layout)];
  return { skip, inked: printedInk(self, skip) };
}

function nearTwin(printed: PrintedInk, a: Float32Array): ((b: Float32Array) => boolean) | null {
  const { width, height, source, cells } = printed;
  const shaped = shapedCells(a, width, cells);
  const view = visibleCells(shaped, source, SAME_PLACE);
  if (shaped.length === 0 || view.length < shaped.length * MIN_VISIBLE) return null;
  const allowed = Math.floor(view.length * (1 - NEAR_TWIN_FIT));
  return (b) => {
    let missed = 0;
    for (const c of view) if (!cellShows(c, a, b, null, width, height) && ++missed > allowed) return false;
    return 1 - missed / view.length >= NEAR_TWIN_FIT;
  };
}

export function prepareLookAlike(printed: Raster, writing: readonly Box[], layout?: PagePrintContract["layout"]) {
  const self = preparedPrinted(printed);
  const { inked } = sheetPrint(self, writing, layout);
  const { b: grid } = fitGrids(self, self.greySums, self.source, SAME_PLACE);
  return { grid, matches: nearTwin(inked, grid) };
}

export function sheetChecker(o: { photo: Raster; printed: Raster; transform: Transform; writing?: readonly Box[]; sheet?: { bend?: Bend; mesh?: Mesh }; layout?: PagePrintContract["layout"] }): (others: readonly Raster[]) => SheetCheck {
  const self = preparedPrinted(o.printed), { greySums } = preparedPhoto(o.photo);
  const shape = o.sheet ? sheetShape(o.sheet, self.source) : undefined;
  const { width, height } = self;
  const { skip, inked } = sheetPrint(self, o.writing ?? [], o.layout);
  const twin = nearTwin(inked, fitGrids(self, self.greySums, self.source, SAME_PLACE).a);
  let grids: { a: Float32Array; b: Float32Array; contrast: (x: number, y: number) => number } | null = null;
  return (others) => {
    let tooUnclear = false, closestReadable = -Infinity;
    const out: SheetCheck = { verdict: "this-page", twins: 0, spots: 0, closest: -Infinity, faint: 0, unclear: 0 };
    for (const raster of others) {
      if (!twin || raster === o.printed || raster.width !== o.printed.width || raster.height !== o.printed.height) continue;
      const held = printedCache.get(raster);
      const otherGrey = held?.greySums ?? summed(toGrey(raster), raster.width, raster.height);
      if (!twin(fitGrids(self, otherGrey, self.source, SAME_PLACE).b)) continue;
      const other = held ?? printedPixels(raster);
      out.twins++;
      if (!grids) { const g = fitGrids(self, greySums, o.photo, o.transform, shape); grids = { ...g, contrast: contrastTiles(g.a, g.b, width, height) }; }
      const { a, b, contrast } = grids;
      const theirs = fitGrids(other, greySums, o.photo, o.transform, shape).a;
      const cells: { x: number; y: number; apart: number }[] = [];
      for (let y = 0; y + FIT_CELL <= height; y += FIT_CELL) for (let x = 0; x + FIT_CELL <= width; x += FIT_CELL) {
        if (skip.some((s) => overlaps(s, { x: x * 2, y: y * 2, width: FIT_CELL * 2, height: FIT_CELL * 2 }))) continue;
        let differ = 0;
        for (let j = 0; j < FIT_CELL; j++) for (let i = 0; i < FIT_CELL; i++) differ += self.ink[(y + j) * width + x + i] ^ other.ink[(y + j) * width + x + i];
        if (differ < CELL_MIN_INK) continue;
        const apart = Math.max(cellApart(a, theirs, width, height, x, y), cellApart(theirs, a, width, height, x, y));
        if (apart >= SPOT_APART * FIT_CELL * FIT_CELL) cells.push({ x, y, apart });
      }
      const spots = spotsOf(cells);
      let unclear = 0;
      const undecided: Box[] = [];
      const suspect = (spot: readonly { x: number; y: number }[]) => boundsOf(spot.flatMap(({ x, y }) =>
        [{ x: x * 2, y: y * 2 }, { x: (x + FIT_CELL) * 2, y: (y + FIT_CELL) * 2 }]));
      for (const spot of spots) {
        const n = spot.length, mid = spot[Math.floor(n / 2)];
        const own = spotContrast(spot, a, b, width, height), gain = Math.max(contrast(mid.x + FIT_CELL / 2, mid.y + FIT_CELL / 2), own, spotContrast(spot, theirs, b, width, height));
        const seen = (gain * gain * spot.reduce((s, c) => s + c.apart, 0)) / (n * FIT_CELL * FIT_CELL);
        if (seen < READABLE) { out.faint++; (out.suspect ??= []).push(suspect(spot)); continue; }
        const score = spotScore(spot, a, theirs, b, width, height, gain);
        out.closest = Math.max(out.closest, score);
        if (score >= OTHER_PRINT) { (out.suspect ??= []).push(suspect(spot)); continue; }
        if (spotPrints(spot, a, width) && own < MIN_SHOWN * gain) {
          out.faint++;
          (out.suspect ??= []).push(suspect(spot));
          continue;
        }
        closestReadable = Math.max(closestReadable, score);
        if (score > -SHEET_MARGIN) { unclear++; undecided.push(suspect(spot)); }
      }
      out.spots += spots.length;
      out.unclear += unclear;
      if (unclear > MAX_UNCLEAR * spots.length) { tooUnclear = true; (out.suspect ??= []).push(...undecided); }
    }
    if (out.closest >= OTHER_PRINT) out.verdict = "another-page";
    else if (out.faint > 0 || tooUnclear) out.verdict = "faint";
    const spot = out.suspect?.[0];
    if (out.verdict === "faint" && out.faint === 1 && out.unclear === 0 && out.spots > 1 && out.suspect?.length === 1
      && spot?.width === FIT_CELL * 2 && spot.height === FIT_CELL * 2 && Number.isFinite(closestReadable) && closestReadable <= -SHEET_MARGIN) {
      out.isolatedFaint = true;
    }
    return out;
  };
}

const boundsOf = (points: readonly Point[]): Box => {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
};

const QR_WINDOW = 0.4;
const QR_TOLERANCE = 0.2;
const QR_SCALE = 3;

function photoBox(photo: Raster, b: Box): Raster {
  const grey = toGrey(photo);
  const data = new Uint8Array(b.width * b.height);
  for (let y = 0; y < b.height; y++) data.set(grey.subarray((b.y + y) * photo.width + b.x, (b.y + y) * photo.width + b.x + b.width), y * b.width);
  return { width: b.width, height: b.height, channels: 1, data };
}

const QR_ZOOMS = [2, 3] as const;

// External (sharp): Lanczos3 (a = 3) kernel matches sharp's default upscaling filter.
const lanczos = (x: number) => {
  if (x === 0) return 1;
  if (Math.abs(x) >= 3) return 0;
  const p = Math.PI * x;
  return (3 * Math.sin(p) * Math.sin(p / 3)) / (p * p);
};

function enlarged(r: Raster, k: number): Raster {
  const taps = (size: number) => Array.from({ length: size * k }, (_, o) => {
    const s = (o + 0.5) / k - 0.5, base = Math.floor(s);
    const at: number[] = [], weights: number[] = [];
    for (let i = base - 2; i <= base + 3; i++) { at.push(Math.max(0, Math.min(size - 1, i))); weights.push(lanczos(s - i)); }
    const sum = weights.reduce((a, b) => a + b, 0);
    return { at, weights: weights.map((w) => w / sum) };
  });
  const across = taps(r.width), down = taps(r.height), W = r.width * k, H = r.height * k;
  const rows = new Float32Array(W * r.height);
  for (let y = 0; y < r.height; y++) for (let x = 0; x < W; x++) {
    const { at, weights } = across[x];
    let v = 0;
    for (let i = 0; i < at.length; i++) v += r.data[y * r.width + at[i]] * weights[i];
    rows[y * W + x] = v;
  }
  const data = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const { at, weights } = down[y];
    for (let x = 0; x < W; x++) {
      let v = 0;
      for (let i = 0; i < at.length; i++) v += rows[at[i] * W + x] * weights[i];
      data[y * W + x] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return { width: W, height: H, channels: 1, data };
}

interface QrGrid { columns: number[]; rows: number[]; pitch: number }

function printedGrid(printed: Raster, qr: FoundQr): QrGrid | null {
  const grey = toGrey(printed), W = printed.width, n = qr.modules, b = boundsOf(qr.corners);
  const pad = 1.5 * Math.max(b.width, b.height) / n;
  const x0 = Math.max(0, Math.floor(b.x - pad)), y0 = Math.max(0, Math.floor(b.y - pad));
  const x1 = Math.min(W, Math.ceil(b.x + b.width + pad)), y1 = Math.min(printed.height, Math.ceil(b.y + b.height + pad));
  const dark = (x: number, y: number) => grey[y * W + x] < 128;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (!dark(x, y)) continue;
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (!(right > left && bottom > top)) return null;
  const pitch = (right - left) / n;
  if (Math.abs(pitch - b.width / n) > 0.5 * pitch || Math.abs((bottom - top) / n - pitch) > 0.25 * pitch) return null;
  const edges = (from: number, to: number, changes: (k: number) => number) => {
    const at = [from];
    for (let i = 1; i < n; i++) {
      const even = from + ((to - from) * i) / n;
      let best = Math.round(even), most = -1;
      for (let k = Math.ceil(even - pitch / 2); k <= Math.floor(even + pitch / 2); k++) {
        const c = changes(k);
        if (c > most || (c === most && Math.abs(k - even) < Math.abs(best - even))) { most = c; best = k; }
      }
      at.push(Math.max(best, at[at.length - 1] + 1));
    }
    at.push(to);
    return at.slice(0, -1).map((e, i) => (e + at[i + 1]) / 2);
  };
  const columnChanges = (k: number) => { let c = 0; for (let y = top; y < bottom; y++) if (dark(k - 1, y) !== dark(k, y)) c++; return c; };
  const rowChanges = (k: number) => { let c = 0; for (let x = left; x < right; x++) if (dark(x, k - 1) !== dark(x, k)) c++; return c; };
  return { columns: edges(left, right, columnChanges), rows: edges(top, bottom, rowChanges), pitch };
}

const QR_GRID_REACH = 1;
const QR_GRID_STEP = 1 / 3;
const QR_GRID_PIXELS = 4;
const QR_GRID_QUIET = 4;

function gridQr(photo: Raster, t: Transform, printed: FoundQr, grid: QrGrid | null): FoundQr | null {
  const grey = toGrey(photo), W = photo.width, H = photo.height;
  const sample = (p: Point) => {
    const fx = Math.max(0, Math.min(W - 1.001, p.x - 0.5)), fy = Math.max(0, Math.min(H - 1.001, p.y - 0.5));
    const x = Math.floor(fx), y = Math.floor(fy), ax = fx - x, ay = fy - y, at = y * W + x;
    return (grey[at] * (1 - ax) + grey[at + 1] * ax) * (1 - ay) + (grey[at + W] * (1 - ax) + grey[at + W + 1] * ax) * ay;
  };
  const [tl, tr, , bl] = printed.corners, n = printed.modules;
  const across = { x: (tr.x - tl.x) / n, y: (tr.y - tl.y) / n }, down = { x: (bl.x - tl.x) / n, y: (bl.y - tl.y) / n };
  const centre = (i: number, j: number, dx: number, dy: number) => grid
    ? { x: grid.columns[i] + dx * grid.pitch, y: grid.rows[j] + dy * grid.pitch }
    : { x: tl.x + across.x * (i + 0.5 + dx) + down.x * (j + 0.5 + dy), y: tl.y + across.y * (i + 0.5 + dx) + down.y * (j + 0.5 + dy) };
  const side = (n + 2 * QR_GRID_QUIET) * QR_GRID_PIXELS;
  const offsets: { dx: number; dy: number }[] = [];
  const steps = Math.round(QR_GRID_REACH / QR_GRID_STEP);
  for (let j = -steps; j <= steps; j++) for (let i = -steps; i <= steps; i++) offsets.push({ dx: i * QR_GRID_STEP, dy: j * QR_GRID_STEP });
  offsets.sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
  for (const { dx, dy } of offsets) {
    const samples = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      samples[j * n + i] = sample(applyTransform(t, centre(i, j, dx, dy)));
    }
    const sorted = Array.from(samples).sort((a, b) => a - b);
    const low = sorted[Math.floor(sorted.length * 0.1)], high = sorted[Math.floor(sorted.length * 0.9)];
    if (high - low < 16) continue;
    const cut = (low + high) / 2;
    const data = new Uint8Array(side * side).fill(255);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (samples[j * n + i] >= cut) continue;
      for (let y = 0; y < QR_GRID_PIXELS; y++) data.fill(0, ((QR_GRID_QUIET + j) * QR_GRID_PIXELS + y) * side + (QR_GRID_QUIET + i) * QR_GRID_PIXELS, ((QR_GRID_QUIET + j) * QR_GRID_PIXELS + y) * side + (QR_GRID_QUIET + i + 1) * QR_GRID_PIXELS);
    }
    const read = readQr({ width: side, height: side, channels: 1, data });
    if (read) return { link: read.link, modules: n, corners: printed.corners.map((c) => ({ x: c.x + across.x * dx + down.x * dy, y: c.y + across.y * dx + down.y * dy })) };
  }
  return null;
}

function qrBound(photo: Raster, sheetMap: Transform, printed: FoundQr, grid: QrGrid | null, page: { width: number; height: number }, mesh?: Mesh, details?: ScanCalibrationDetails): boolean {
  const b = boundsOf(printed.corners), size = Math.max(b.width, b.height);
  const x = Math.max(0, b.x - QR_WINDOW * size), y = Math.max(0, b.y - QR_WINDOW * size);
  const window = { x, y, width: Math.min(page.width, b.x + b.width + QR_WINDOW * size) - x, height: Math.min(page.height, b.y + b.height + QR_WINDOW * size) - y };
  const corners = [{ x: window.x, y: window.y }, { x: window.x + window.width, y: window.y }, { x: window.x + window.width, y: window.y + window.height }, { x: window.x, y: window.y + window.height }];
  const t = mesh ? perspectiveTransform(corners, corners.map((p) => applyTransform(sheetMap, meshAt(mesh, p.x, p.y)))) ?? sheetMap : sheetMap;
  const inverse = invert(t);
  if (!inverse) return false;
  const decides = (found: FoundQr | null, toPage: (c: Point) => Point) => {
    if (found && details) noteScanCode(details, found.corners.map(c => applyTransform(t, toPage(c))), found.link === printed.link);
    return found && found.link === printed.link && found.corners.every((c, i) => distance(toPage(c), printed.corners[i]) <= QR_TOLERANCE * size);
  };
  const seenAt = boundsOf([{ x: window.x, y: window.y }, { x: window.x + window.width, y: window.y }, { x: window.x + window.width, y: window.y + window.height }, { x: window.x, y: window.y + window.height }].map((p) => applyTransform(t, p)));
  const x0 = Math.max(0, Math.floor(seenAt.x)), y0 = Math.max(0, Math.floor(seenAt.y));
  const x1 = Math.min(photo.width, Math.ceil(seenAt.x + seenAt.width)), y1 = Math.min(photo.height, Math.ceil(seenAt.y + seenAt.height));
  if (x1 > x0 && y1 > y0) {
    const box = photoBox(photo, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
    const own = readQr(box);
    if (own) return !!decides(own, (c) => applyTransform(inverse, { x: x0 + c.x, y: y0 + c.y }));
    for (const zoom of QR_ZOOMS) {
      const zoomed = readQr(enlarged(box, zoom));
      if (zoomed) return !!decides(zoomed, (c) => applyTransform(inverse, { x: x0 + c.x / zoom, y: y0 + c.y / zoom }));
    }
  }
  const byModule = gridQr(photo, t, printed, grid);
  if (byModule) return !!decides(byModule, (c) => c);
  const seen = readQr(warpBox(photo, t, window, { width: Math.round(window.width * QR_SCALE), height: Math.round(window.height * QR_SCALE) }));
  if (seen) return !!decides(seen, (c) => ({ x: window.x + c.x / QR_SCALE, y: window.y + c.y / QR_SCALE }));
  const recovered = photoQrCache.get(photo)?.found.get(printed.link);
  return !!decides(wholePhotoQr(photo) ?? (recovered?.rectified ? recovered : null), (c) => applyTransform(inverse, c));
}

const wholeQrCache = new WeakMap<Raster, FoundQr | null>();
function wholePhotoQr(photo: Raster): FoundQr | null {
  if (!wholeQrCache.has(photo)) wholeQrCache.set(photo, readQr(photo, "attemptBoth"));
  return wholeQrCache.get(photo)!;
}

const photoQrCache = new WeakMap<Raster, { found: Map<string, FoundQr>; remaining: Generator<FoundQr> }>();
function* zoomedPhotoCodes(photo: Raster): Generator<FoundQr> {
  yield* outlinePhotoCodes(photo);
  const grey: Raster = { ...photo, channels: 1, data: toGrey(photo) };
  for (const [zoom, part, windows] of QR_ZOOM_PASSES) {
    const width = Math.floor(photo.width * part), height = Math.floor(photo.height * part);
    if (width < 16 || height < 16) continue;
    for (const [sx, sy] of windows) {
      const x0 = Math.min(Math.round(sx * photo.width), photo.width - width), y0 = Math.min(Math.round(sy * photo.height), photo.height - height);
      const read = readQr(enlarged(photoBox(grey, { x: x0, y: y0, width, height }), zoom), "attemptBoth");
      if (read) yield { ...read, corners: read.corners.map((c) => ({ x: x0 + c.x / zoom, y: y0 + c.y / zoom })) };
    }
  }
}

function photoQr(photo: Raster, link: string): FoundQr | null {
  const whole = wholePhotoQr(photo);
  if (whole?.link === link) return whole;
  const cache = photoQrCache.get(photo) ?? { found: new Map<string, FoundQr>(), remaining: zoomedPhotoCodes(photo) };
  photoQrCache.set(photo, cache);
  while (!cache.found.has(link)) {
    const next = cache.remaining.next();
    if (next.done) return null;
    if (!cache.found.has(next.value.link)) cache.found.set(next.value.link, next.value);
  }
  return cache.found.get(link) ?? null;
}

function armsFit(marks: readonly MarkShape[], t: Transform): boolean {
  const inverse = invert(t);
  if (!inverse) return false;
  const lengths: number[] = [];
  for (const m of marks) {
    const corner = applyTransform(inverse, m.corner);
    for (const tip of m.tips) {
      const end = applyTransform(inverse, tip);
      const length = distance(corner, end);
      if (Math.min(Math.abs(end.x - corner.x), Math.abs(end.y - corner.y)) > 0.2 * length) return false;
      lengths.push(length);
    }
  }
  return Math.min(...lengths) / Math.max(...lengths) >= 0.5;
}

const QR_PLACE_ROUNDS = [320, 640, 1280, Infinity];
const QR_PLACE_MIN_PATCHES = 8;
const MARK_ARM = 0.022;
const MARK_NEAR = 3;
const MARK_SURE = 1.5;
const MARK_ALIGNMENT = Math.cos((30 * Math.PI) / 180);
const MARK_WEIGHT = 10;

interface QrPlacement { t: Transform; turns: 0 | 1 | 2 | 3; fit: number; mesh?: Mesh; marks: Point[]; missing: ScanMark[]; hidden: ScanMark[] }

function placedByQr(photo: Raster, printed: Raster, printedQr: FoundQr, ink: PrintedInk, greySums: Uint32Array, shapes: readonly MarkShape[], stored: readonly Point[], page: { width: number; height: number }, qrGrid: PreparedPrinted["qrGrid"], details: ScanCalibrationDetails, layout: ReturnType<typeof scanLayoutPixels> | null, writing: readonly Box[]): QrPlacement | null | "retake" {
  const markless = layout !== null && layout.marks.length === 0;
  const code = photoQr(photo, printedQr.link);
  if (!code) {
    if (!markless) return null;
    const otherCode = wholeQrCache.get(photo) || photoQrCache.get(photo)?.found.size;
    details.retakeCause = otherCode ? "unknown" : diagnoseUnreadablePhoto(photo);
    return "retake";
  }
  details.placement = 2;
  noteScanCode(details, code.corners, true);
  let t = fitLinear(printedQr.corners, code.corners, "similarity");
  if (!t) return null;
  const { width, height } = ink;
  const columns = Math.ceil(width / MESH_STEP) + 1, rows = Math.ceil(height / MESH_STEP) + 1;
  const middle = { x: printedQr.corners.reduce((s, c) => s + c.x, 0) / 4, y: printedQr.corners.reduce((s, c) => s + c.y, 0) / 4 };
  let pairs: { from: Point; to: Point }[] = [];
  let wholePrintPatches = false;
  for (const [round, reach] of QR_PLACE_ROUNDS.entries()) {
    const fit = (from: Point[], to: Point[]) => round < 2 ? fitLinear(from, to, "similarity") : round < 3 ? fitLinear(from, to, "affine") : fitTransform(from, to);
    const { a, b } = fitGrids(ink, greySums, photo, t);
    const sa = shrink(a, width, height, MESH_COARSE), sb = shrink(b, width, height, MESH_COARSE);
    const nodes: { i: number; j: number; x: number; y: number }[] = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
      if (Math.hypot(i * MESH_STEP * 2 - middle.x, j * MESH_STEP * 2 - middle.y) <= reach) nodes.push({ i, j, x: (i * MESH_STEP) / MESH_COARSE, y: (j * MESH_STEP) / MESH_COARSE });
    }
    const kept = agreeing(matchPatches(sa.g, sb.g, sa.w, sa.h, nodes, MESH_COARSE_PATCH, MESH_REACH, MESH_COARSE).anchors, MESH_AGREE_COARSE / MESH_COARSE);
    details.qrPatches = kept.length;
    if (kept.length < QR_PLACE_MIN_PATCHES) { if (layout) break; return null; }
    const by = MESH_COARSE * 2;
    pairs = kept.map((k) => {
      const from = { x: k.i * MESH_STEP * 2, y: k.j * MESH_STEP * 2 };
      return { from, to: applyTransform(t!, { x: from.x + k.dx * by, y: from.y + k.dy * by }) };
    });
    let next = fit(pairs.map((p) => p.from), pairs.map((p) => p.to));
    if (!next) { if (layout) break; return null; }
    const errors = pairs.map((p) => distance(applyTransform(next!, p.from), p.to)), cut = Math.max(4, 3 * [...errors].sort((x, y) => x - y)[errors.length >> 1]);
    const close = pairs.filter((_, k) => errors[k] <= cut);
    if (close.length >= QR_PLACE_MIN_PATCHES) { pairs = close; next = fit(pairs.map((p) => p.from), pairs.map((p) => p.to)) ?? next; }
    t = next;
    if (reach === Infinity) {
      const support = boundsOf(close.map(({ from }) => from));
      wholePrintPatches = close.length >= 20 && support.width > page.width * 0.55 && support.height > page.height * 0.55;
    }
  }
  const first: FitEvidence = {};
  const firstFit = pageFit(ink, greySums, photo, t, MIN_PAGE_FIT, first);
  const at = (p: Point) => photoPointOf(t!, first.mesh, p);
  const scale = distance(at({ x: 0, y: page.height / 2 }), at({ x: page.width, y: page.height / 2 })) / page.width;
  const length = layout?.marks[0]?.width ?? MARK_ARM * page.width, stroke = layout?.stroke || length / 5;
  const arm = length * scale;
  const found: { at: number; corner: Point }[] = [], missing: ScanMark[] = [], hidden: ScanMark[] = [];
  for (let k = 0; k < (markless ? 0 : 4); k++) {
    const p = at(stored[k]);
    const inward = { x: stored[k].x < page.width / 2 ? 1 : -1, y: stored[k].y < page.height / 2 ? 1 : -1 };
    const footprint = [[0, 0], [length, 0], [length, stroke], [stroke, stroke], [stroke, length], [0, length]];
    const inPhoto = footprint.every(([x, y], i) => {
      const next = footprint[(i + 1) % footprint.length];
      return Array.from({ length: 9 }, (_, step) => {
        const q = at({ x: stored[k].x + inward.x * (x + (next[0] - x) * step / 8),
          y: stored[k].y + inward.y * (y + (next[1] - y) * step / 8) });
        return q.x > 0 && q.y > 0 && q.x < photo.width - 1 && q.y < photo.height - 1;
      }).every(Boolean);
    });
    if (!inPhoto) { missing.push(SCAN_MARKS[k]); continue; }
    const arms = [unit(p, at({ x: stored[k].x + inward.x * 50, y: stored[k].y })), unit(p, at({ x: stored[k].x, y: stored[k].y + inward.y * 50 }))];
    let nearest: MarkShape | null = null;
    for (const s of shapes) {
      if (distance(s.corner, p) > MARK_NEAR * arm || (nearest && distance(s.corner, p) >= distance(nearest.corner, p))) continue;
      if (s.arm < 0.5 * arm || s.arm > 2 * arm) continue;
      const tips = s.tips.map((tip) => unit(s.corner, tip));
      if (arms.every((d) => tips.some((e) => dot(d, e) >= MARK_ALIGNMENT))) nearest = s;
    }
    if (!nearest || distance(nearest.corner, p) > MARK_SURE * arm) { hidden.push(SCAN_MARKS[k]); continue; }
    found.push({ at: k, corner: nearest.corner });
  }
  let placed = t, sheet = first, fit = firstFit;
  if (layout && markless) {
    const photoGrey = toGrey(photo);
    const qr = printedQr.corners.map((from, i) => ({ from, to: code.corners[i] }));
    const confirm = (place: (p: Point) => Point, pinPrint = false) => anchoredFit({ printed, printedGrey: () => toGrey(printed), photo, photoGrey, layout, writing, page, details,
      place, qr,
      fit: (pairs, weights) => {
        const next = fitTransform(pairs.map((p) => p.from), pairs.map((p) => p.to), weights);
        if (!next) return null;
        const inverse = pinPrint ? invert(next) : null;
        const pins = inverse ? pairs.map(({ from, to }) => {
          const at = applyTransform(inverse, to);
          return { ...from, dx: at.x - from.x, dy: at.y - from.y };
        }) : [];
        const evidence: FitEvidence = {}, score = pageFit(ink, greySums, photo, next, MIN_PAGE_FIT, evidence, pins, true, pinPrint);
        return { place: (p: Point) => photoPointOf(next, evidence.mesh, p), result: { t: next, sheet: evidence, fit: score } };
      } });
    let diagnosisMap: Parameters<typeof diagnoseRetake>[2];
    let anchored = confirm((p) => photoPointOf(t, first.mesh, p));
    if (anchored) details.qrSeed = "print-patches";
    if (!anchored) {
      const grey = (x: number, y: number) => boxMean(greySums, photo.width, photo.height, x - 2, y - 2, x + 2, y + 2);
      const color = (x: number, y: number) => {
        const at = Math.round(y) * photo.width + Math.round(x);
        return paperChroma(photo.data, at * 3);
      };
      const corners = [{ x: 0, y: 0 }, { x: page.width, y: 0 }, { x: page.width, y: page.height }, { x: 0, y: page.height }];
      const codeWidth = distance(code.corners[0], code.corners[1]);
      const scored = paperEdgeOutlines(photo, photoGrey, page, qr).flatMap(({ outline, score }) => {
        const seed = perspectiveTransform(corners, outline);
        if (!seed) return [];
        const errors = qr.map(({ from, to }) => distance(applyTransform(seed, from), to) / codeWidth);
        if (Math.max(...errors) > 0.45) return [];
        return [{ score: score - 3 * errors.reduce((sum, e) => sum + e ** 2, 0), outline: outline.map((to, i) => ({ from: corners[i], to })), qrError: Math.max(...errors) }];
      }).sort((a, b) => b.score - a.score);
      for (const { outline, qrError } of scored.slice(0, 10)) {
        const seed = perspectiveTransform(outline.map((p) => p.from), outline.map((p) => p.to));
        if (!seed) continue;
        const at = (p: Point) => applyTransform(seed, p);
        const edges = [...paperEdges(photo, grey, at, page), ...(photo.channels === 3
          ? paperEdges(photo, color, at, page, { contrast: 2, sampleReach: 8 }) : [])];
        const sides = new Set(edges.map(({ from }) => from.x === 0 ? "left" : from.x === page.width ? "right" : from.y === 0 ? "top" : "bottom"));
        if (!diagnosisMap && qrError <= 0.15 && sides.size >= 3) diagnosisMap = { corners: outline.map(({ to }) => to), map: seed };
        if (edges.length < 5) continue;
        const pairs = [...outline, ...qr, ...edges];
        const refined = fitTransform(pairs.map((p) => p.from), pairs.map((p) => p.to),
          [...outline.map(() => 0.15), ...qr.map(() => 2), ...edges.map(() => 1)]) ?? seed;
        anchored = confirm((p) => applyTransform(refined, p), true);
        if (anchored && anchored.fit >= MIN_PAGE_FIT && qrBound(photo, anchored.t, printedQr, qrGrid, page, anchored.sheet.mesh)) {
          details.qrSeed = "paper-edges";
          break;
        }
        anchored = null;
      }
    }
    if (!anchored) {
      if (!diagnosisMap && wholePrintPatches && firstFit >= MIN_PAGE_FIT) {
        const corners = [{ x: 0, y: 0 }, { x: page.width, y: 0 }, { x: page.width, y: page.height }, { x: 0, y: page.height }]
          .map((p) => applyTransform(t, p));
        const qrError = Math.max(...qr.map(({ from, to }) => distance(applyTransform(t, from), to)));
        if (qrError <= distance(code.corners[0], code.corners[1]) * 0.15) diagnosisMap = { corners, map: t };
      }
      details.retakeCause = diagnoseRetake({ ...photo, grey: photoGrey }, page, diagnosisMap);
      return "retake";
    }
    ({ t: placed, sheet, fit } = anchored);
  }
  const edges = markless ? [] : paperEdges(photo, (x, y) => boxMean(greySums, photo.width, photo.height, x - 2, y - 2, x + 2, y + 2), (p) => applyTransform(t, p), page);
  if (found.length || edges.length) {
    const marks = found.map((f) => ({ from: stored[f.at], to: f.corner }));
    const qr = printedQr.corners.map((from, i) => ({ from, to: code.corners[i] }));
    const anchors = [...pairs, ...edges, ...qr, ...marks];
    const weights = [...pairs.map(() => 1), ...edges.map(() => 2), ...qr.map(() => 2), ...marks.map(() => MARK_WEIGHT)];
    const refined = fitTransform(anchors.map((p) => p.from), anchors.map((p) => p.to), weights);
    const back = refined && invert(refined);
    if (refined && back) {
      const pins = marks.map(({ from, to }) => {
        const q = applyTransform(back, to);
        return { ...from, dx: q.x - from.x, dy: q.y - from.y };
      });
      const refinedSheet: FitEvidence = {};
      const refinedFit = pageFit(ink, greySums, photo, refined, MIN_PAGE_FIT, refinedSheet, pins);
      if (refinedFit >= MIN_PAGE_FIT && qrBound(photo, refined, printedQr, qrGrid, page, refinedSheet.mesh)) {
        placed = refined;
        sheet = refinedSheet;
        fit = refinedFit;
      }
    }
  }
  if (sheet.fit) details.pageFit = { ...sheet.fit, placement: 2 };
  noteScanMarks(details, hidden, missing);
  if (fit < MIN_PAGE_FIT) return null;
  const right = { x: applyTransform(placed, { x: page.width, y: page.height / 2 }).x - applyTransform(placed, { x: 0, y: page.height / 2 }).x, y: applyTransform(placed, { x: page.width, y: page.height / 2 }).y - applyTransform(placed, { x: 0, y: page.height / 2 }).y };
  const turns = (((Math.round(Math.atan2(right.y, right.x) / (Math.PI / 2)) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
  const marks = stored.map((s, k) => found.find((f) => f.at === k)?.corner ?? photoPointOf(placed, sheet.mesh, s));
  return { t: placed, turns, fit, ...(sheet.mesh ? { mesh: sheet.mesh } : {}), marks, missing, hidden };
}

const photoPointOf = (t: Transform, mesh: Mesh | undefined, p: Point) => applyTransform(t, mesh ? meshAt(mesh, p.x, p.y) : p);

export function calibratePhoto(o: { photo: Raster; printed: Raster; contract: PhotoContract; pageLink: string; writing?: readonly Box[]; manualPlacement?: boolean }): CalibrationResult {
  if (o.contract.status !== "available") return { status: "unavailable", reason: o.contract.reason };
  const { contract, revision } = o.contract;
  const { photo, printed } = o;
  const pageSize = contract.coordinates.image;
  if (contract.layout !== undefined && (!isScanLayout(contract.layout) || printed.width !== pageSize.width || printed.height !== pageSize.height)) return { status: "unavailable", reason: "no-contract" };
  const layout = contract.layout ? scanLayoutPixels(contract.layout, pageSize) : null;
  const prepared = preparedPrinted(printed);
  const printedQr = prepared.qr;
  const details: ScanCalibrationDetails = { qrRead: 0 };
  if (!printedQr || printedQr.link !== o.pageLink || (layout && !printedQr.corners.every(({ x, y }) =>
    x >= layout.qr.x && x <= layout.qr.x + layout.qr.width && y >= layout.qr.y && y <= layout.qr.y + layout.qr.height))) return { status: "refused", reason: "qr-mismatch", details };
  const { greySums, quads, shapes } = preparedPhoto(photo);
  details.markCandidates = shapes.length;
  const ink = printedInk(prepared, [...(o.writing ?? []), boundsOf(printedQr.corners), ...(layout?.marks ?? markPrint(prepared.source))]);
  const stored = SCAN_MARKS.map((m) => contract.marks.points[m]);
  const markless = layout !== null && layout.marks.length === 0;
  let refusal: CalibrationRefusal = markless ? "page-mismatch" : quads.length === 0 ? "marks-missing" : "marks-inconsistent";
  const followers: { order: MarkShape[]; t: Transform; turns: 0 | 1 | 2 | 3; fit: number; mesh?: Mesh; next: number | null }[] = [];
  for (const bent of [false, true]) for (const quad of followers.length || markless ? [] : quads) {
    const sides = quad.map((m, i) => distance(m.corner, quad[(i + 1) % 4].corner));
    if (Math.min(sides[0], sides[2]) / Math.max(sides[0], sides[2]) < MIN_SIDE_RATIO || Math.min(sides[1], sides[3]) / Math.max(sides[1], sides[3]) < MIN_SIDE_RATIO) continue;
    const across = (sides[0] + sides[2]) / (sides[1] + sides[3]);
    const printedAcross = distance(stored[0], stored[1]) / distance(stored[1], stored[2]);
    const ways = ([0, 1, 2, 3] as const).flatMap((turns) => {
      const shape = turns % 2 === 0 ? across : 1 / across;
      if (Math.abs(Math.log(shape / printedAcross)) > Math.abs(Math.log(printedAcross))) return [];
      const order = stored.map((_, i) => quad[(i + turns) % 4]);
      const t = perspectiveTransform(stored, order.map((m) => m.corner));
      if (!t || !armsFit(order, t)) return [];
      const found: FitEvidence = {};
      const fit = pageFit(ink, greySums, photo, t, MIN_PAGE_FIT, found, stored.map((p) => ({ ...p, dx: 0, dy: 0 })), bent);
      return [{ turns, order, t, fit, measured: found.fit, ...(found.mesh ? { mesh: found.mesh } : {}) }];
    }).sort((a, b) => b.fit - a.fit);
    if (ways.length === 0) continue;
    const best = ways[0];
    if (best.measured && best.fit > (details.pageFit?.score ?? -1)) details.pageFit = { ...best.measured, placement: 1 };
    if (best.fit < MIN_PAGE_FIT) { refusal = "page-mismatch"; continue; }
    followers.push({ ...best, next: ways[1]?.fit ?? null });
  }
  const oneSheet = followers.length > 1 && followers.every((a, i) => followers.every((b, j) => j <= i || a.order.filter((m) => b.order.includes(m)).length >= 2));
  const codeAt = (c: { t: Transform; mesh?: Mesh }) => qrBound(photo, c.t, printedQr, prepared.qrGrid, pageSize, c.mesh, details);
  const unplaced = (reason: CalibrationRefusal, bound = false): CalibrationResult => {
    const match = !bound && photoQr(photo, o.pageLink);
    const seen = match || wholeQrCache.get(photo) || photoQrCache.get(photo)?.found.values().next().value;
    if (seen) noteScanCode(details, seen.corners, seen.link === o.pageLink);
    return { status: bound || match ? "review" : "refused", reason, details };
  };
  if (followers.length > 1 && !oneSheet) return unplaced("ambiguous-page", followers.some(codeAt));
  const calibration = (c: { t: Transform; turns: 0 | 1 | 2 | 3; fit: number; mesh?: Mesh; marks: Point[] }, more: Partial<Calibration> = {}): CalibrationResult => {
    details.placement = more.placedBy === "qr" ? 2 : 1;
    noteScanMarks(details, more.hiddenMarks ?? [], more.missingMarks ?? []);
    if (!codeAt(c) && !(o.manualPlacement && followers.length === 1 && !more.placedBy)) return unplaced("qr-mismatch");
    return {
      status: "calibrated", details,
      calibration: {
        version: CALIBRATION_VERSION, revision, photo: { width: photo.width, height: photo.height },
        marks: Object.fromEntries(SCAN_MARKS.map((m, i) => [m, c.marks[i]])) as Record<ScanMark, Point>,
        transform: c.t, quarterTurns: c.turns, pageFit: Math.round(c.fit * 1000) / 1000,
        ...(c.mesh ? { mesh: c.mesh } : {}), ...more,
      },
    };
  };
  if (oneSheet || followers.length === 0) {
    const placed = placedByQr(photo, printed, printedQr, ink, greySums, shapes, stored, pageSize, prepared.qrGrid, details, layout, o.writing ?? []);
    if (placed === "retake") return { status: "refused", reason: "retake", details };
    if (!placed) return unplaced(oneSheet ? "ambiguous-page" : refusal);
    return calibration(placed, { placedBy: "qr", missingMarks: placed.missing, ...(placed.hidden.length ? { hiddenMarks: placed.hidden } : {}) });
  }
  const [best] = followers;
  if (best.next !== null && best.next >= MIN_PAGE_FIT) return unplaced("orientation-unclear", codeAt(best));
  return calibration({ ...best, marks: best.order.map((m) => m.corner) });
}

export const calibrationForPhoto = (c: Calibration, photo: { printedRevision: string | null }): Calibration | null =>
  (c.revision === photo.printedRevision && (c.version === 1 || c.version === CALIBRATION_VERSION) ? c : null);

const SNAP_LIMIT = 8;
const ANSWER_TEXT_DISTANCE = 96;

export function boxDistance(a: Box, b: Box): number {
  return Math.hypot(Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width),
    Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height));
}

export function answerPlacement(o: { photo: Raster; printed: Raster; calibration: Calibration; writing: readonly Box[]; layout?: PagePrintContract["layout"] }) {
  const { photo, printed, calibration, writing } = o;
  const prepared = preparedPrinted(printed), { greySums } = preparedPhoto(photo);
  const photoGrey = toGrey(photo);
  const { width, height, source } = prepared;
  const ink = printedInk(prepared, [...writing.map((b) => ({ x: b.x - 3, y: b.y - 3, width: b.width + 6, height: b.height + 6 })),
    ...(prepared.qr ? [boundsOf(prepared.qr.corners)] : []), ...markPrint(prepared.source, o.layout)], FIT_CELL / 2);
  const shape = sheetShape(calibration, source), t = calibration.transform;
  const at = (x: number, y: number) => applyTransform(t, shape ? shape(x, y) : { x, y });
  let grids: { a: Float32Array; b: Float32Array } | undefined;
  let perspectiveGrids: typeof grids;
  const cellBox = (c: { x: number; y: number }): Box => ({ x: c.x * 2, y: c.y * 2, width: FIT_CELL * 2, height: FIT_CELL * 2 });
  const cells = visibleCells(ink.cells, photo, t, shape);
  return (box: Box, checkPrint: boolean): AnswerPlacement => {
    const near = cells.map((c) => ({ c, gap: boxDistance(box, cellBox(c)) })).filter(({ gap }) => gap <= ANSWER_TEXT_DISTANCE)
      .sort((a, b) => a.gap - b.gap);
    const nearest = near.filter(({ gap }) => gap <= (near[0]?.gap ?? 0) + 24).slice(0, 6).map(({ c }) => c);
    const original = { box, offset: { x: 0, y: 0 } };
    if (checkPrint || nearest.length >= 2) {
      grids ??= fitGrids(prepared, greySums, photo, t, shape);
      const measure = ({ a, b }: NonNullable<typeof grids>) => {
        const local = shapedCells(a, width, nearest);
        return { shown: local.filter((c) => cellShows(c, a, b, ink.ink, width, height)).length, examined: local.length,
          required: Math.max(checkPrint ? 1 : 0, Math.ceil(local.length * 0.75)) };
      };
      let ring = measure(grids);
      if (ring.shown < ring.required && o.layout?.version === 3) {
        perspectiveGrids ??= fitGrids(prepared, greySums, photo, t, shape, true);
        const adjusted = measure(perspectiveGrids);
        if (adjusted.shown > ring.shown) ring = { ...adjusted, required: Math.max(adjusted.required, ring.required) };
      }
      if (ring.shown < ring.required) return { ...original, issue: "covered", ring };
    }

    const samples: { x: number; y: number; grey: number }[] = [];
    const append = (x: number, y: number) => {
      const p = at(x, y);
      if (p.x < SNAP_LIMIT + 2 || p.y < SNAP_LIMIT + 2 || p.x >= photo.width - SNAP_LIMIT - 2 || p.y >= photo.height - SNAP_LIMIT - 2) return;
      const grey = boxMean(prepared.greySums, source.width, source.height, x - 0.5, y - 0.5, x + 0.5, y + 0.5);
      samples.push({ ...p, grey });
    };
    const axis = (vertical: boolean, reverse = false) => {
      const start = vertical ? box.y : box.x, length = vertical ? box.height : box.width;
      const sides = vertical ? [box.x, box.x + box.width] : [box.y, box.y + box.height];
      if (reverse) sides.reverse();
      const step = Math.max(2, Math.floor(length / 48));
      for (const side of sides) {
        const point = (along: number, across: number) => vertical ? { x: across, y: along } : { x: along, y: across };
        const positions = [];
        for (let along = start + length * 0.12; along < start + length * 0.88; along += step) positions.push(along);
        for (let delta = -3; delta <= 3; delta++) {
          const line = positions.map((along) => point(along, side + delta));
          const dark = line.filter(({ x, y }) => boxMean(prepared.greySums, source.width, source.height, x, y, x + 1, y + 1) < 185);
          if (dark.length < Math.max(4, positions.length * 0.75)) continue;
          for (const along of positions) for (let d = -4; d <= 4; d++) {
            const p = point(along, side + delta + d);
            append(p.x, p.y);
          }
          return true;
        }
      }
      return false;
    };
    const across = axis(true), vertical = samples.splice(0), down = axis(false);
    if (!across || !down) {
      samples.length = 0;
      for (const c of nearest.slice(0, 3)) for (let y = 0; y < FIT_CELL; y++) for (let x = 0; x < FIT_CELL; x++) append((c.x + x) * 2 + 1, (c.y + y) * 2 + 1);
    }
    if (!samples.length) return original;
    const foreshortened = o.layout?.version === 3 && Math.abs(t[6] * source.width) + Math.abs(t[7] * source.height) > 0.13;
    let match = snapPrint(across && down ? [vertical, samples] : [samples], photoGrey, photo.width, SNAP_LIMIT, foreshortened);
    if (o.layout?.version === 3 && across && down && match?.atLimit) {
      samples.length = 0;
      if (axis(false, true)) {
        const retry = snapPrint([vertical, samples], photoGrey, photo.width, SNAP_LIMIT, foreshortened);
        if (retry && !retry.atLimit) match = retry;
      }
    }
    if (!match) return checkPrint || (across && down) ? { ...original, issue: "alignment" } : original;
    const { offset } = match;
    if (match.atLimit) return { ...original, offset, issue: "alignment" };
    const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const p = at(mid.x, mid.y), u = at(mid.x + 1, mid.y), v = at(mid.x, mid.y + 1);
    const ax = u.x - p.x, ay = u.y - p.y, bx = v.x - p.x, by = v.y - p.y, determinant = ax * by - bx * ay;
    if (Math.abs(determinant) < 0.01) return { ...original, offset, issue: "alignment" };
    const dx = (offset.x * by - offset.y * bx) / determinant, dy = (ax * offset.y - ay * offset.x) / determinant;
    const moved = { ...box, x: box.x + dx, y: box.y + dy };
    if (moved.x < 0 || moved.y < 0 || moved.x + moved.width > source.width || moved.y + moved.height > source.height) {
      return { ...original, offset, issue: "alignment" };
    }
    return { box: moved, offset };
  };
}

export function straightenedPage(photo: Raster, c: Calibration, contract: PagePrintContract): Raster {
  const { width, height } = contract.coordinates.image;
  return warpBox(photo, c.transform, { x: 0, y: 0, width, height }, { width, height }, sheetShape(c, { width, height }));
}

const CROP_MARGIN = 0.1;
const CROP_MARGIN_LIMIT = 10;
export const cropMargin = (box: Box) => Math.min(CROP_MARGIN_LIMIT, CROP_MARGIN * Math.min(box.width, box.height));
const CROP_MAX_SCALE = 2.5;
const CROP_MAX_SIDE = 1600;

export function cropBox(photo: Raster, c: Calibration, contract: PagePrintContract, printedBox: Box, reach?: Box): Raster {
  const box = reach ?? printedBox, margin = reach ? 0 : cropMargin(box);
  const { width: iw, height: ih } = contract.coordinates.image;
  const x0 = Math.max(0, box.x - margin), y0 = Math.max(0, box.y - margin);
  const x1 = Math.min(iw, box.x + box.width + margin), y1 = Math.min(ih, box.y + box.height + margin);
  const cut = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  const page = { width: iw, height: ih };
  const a = photoPoint(c, page, { x: x0, y: y0 }), b = photoPoint(c, page, { x: x1, y: y0 }), d = photoPoint(c, page, { x: x0, y: y1 });
  const scale = Math.min(CROP_MAX_SCALE, Math.max(1, Math.max(distance(a, b) / cut.width, distance(a, d) / cut.height)));
  const fit = Math.min(1, CROP_MAX_SIDE / (Math.max(cut.width, cut.height) * scale));
  return warpBox(photo, c.transform, cut, { width: Math.max(1, Math.round(cut.width * scale * fit)), height: Math.max(1, Math.round(cut.height * scale * fit)) }, sheetShape(c, page));
}

export function cropInPhoto(c: Pick<Calibration, "transform" | "bend" | "mesh" | "photo">, contract: PagePrintContract, box: Box, exact = false): boolean {
  const margin = exact ? 0 : cropMargin(box);
  const page = contract.coordinates.image;
  const x0 = Math.max(0, box.x - margin), y0 = Math.max(0, box.y - margin);
  const x1 = Math.min(page.width, box.x + box.width + margin), y1 = Math.min(page.height, box.y + box.height + margin);
  const steps = 8;
  for (let k = 0; k <= steps; k++) {
    const u = x0 + ((x1 - x0) * k) / steps, v = y0 + ((y1 - y0) * k) / steps;
    for (const p of [{ x: u, y: y0 }, { x: u, y: y1 }, { x: x0, y: v }, { x: x1, y: v }]) {
      const q = photoPoint(c, page, p);
      if (!(q.x >= 1 && q.y >= 1 && q.x <= c.photo.width - 2 && q.y <= c.photo.height - 2)) return false;
    }
  }
  return true;
}

export interface CropItem {
  number: number;
  itemId: string;
  regionId: string;
  regionIds?: string[];
  box: Box;
}

export interface CropQuestion {
  number: number;
  package: QuestionPackage | null;
  regions: readonly PrintedRegion[] | null;
  box?: Box;
}

export function cropPlan(questions: readonly CropQuestion[], v2 = false): { crops: CropItem[]; notSupported: number[] } {
  const crops: CropItem[] = [], notSupported: number[] = [];
  for (const q of [...questions].sort((a, b) => a.number - b.number)) {
    const regions = cropRegions(q, v2);
    if (!regions.length) { notSupported.push(q.number); continue; }
    const x = Math.min(...regions.map(r => r.box.x)), y = Math.min(...regions.map(r => r.box.y));
    const right = Math.max(...regions.map(r => r.box.x + r.box.width)), bottom = Math.max(...regions.map(r => r.box.y + r.box.height));
    crops.push({ number: q.number, itemId: q.package!.id, regionId: regions[0].id,
      ...(regions.length > 1 ? { regionIds: regions.map(r => r.id) } : {}), box: { x, y, width: right - x, height: bottom - y } });
  }
  return { crops, notSupported };
}
