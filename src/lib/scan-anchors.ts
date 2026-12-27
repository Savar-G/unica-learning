import type { Raster } from "@/lib/scan-calibration";
import type { ScanCalibrationDetails } from "@/lib/scan-calibration-details";
import type { scanLayoutPixels } from "@/lib/workbook-print-layout";
import type { Box, Point } from "@/lib/workbook-print-contract";

type AnchorLayout = ReturnType<typeof scanLayoutPixels>;
type Pair = { from: Point; to: Point };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

const ANCHOR_SIZE = 64;
const ANCHOR_STEP = 2;
const ANCHOR_INSET = 4;
const ANCHOR_STRUCTURE = 900;
const ANCHOR_REACH = 0.045;
const ANCHOR_MATCH = 0.6;
export const ANCHOR_RESIDUAL = 2.5;
const ANCHOR_ROUNDS = 3;
const ROUGH_SHARE = 5;
const ROUGH_MARGIN = 0.25;

interface AnchorWindow { corner: string; centre: Point; points: Point[]; values: Float32Array }

const anchorCache = new WeakMap<Raster, Map<string, AnchorWindow[]>>();

function anchorWindows(printed: Raster, toGrey: () => Uint8Array, corners: AnchorLayout["anchors"], skip: readonly Box[], writing: readonly Box[]): AnchorWindow[] {
  const key = JSON.stringify([corners, skip, writing]);
  const held = anchorCache.get(printed)?.get(key);
  if (held) return held;
  const grey = toGrey(), { width, height } = printed, half = ANCHOR_SIZE / 2;
  const at = (x: number, y: number) => grey[Math.min(height - 1, Math.max(0, Math.round(y))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))];
  const blank = writing.map((b) => ({ x: b.x + ANCHOR_INSET, y: b.y + ANCHOR_INSET, width: b.width - 2 * ANCHOR_INSET, height: b.height - 2 * ANCHOR_INSET }));
  const written = (x: number, y: number) => blank.some((b) => x >= b.x && y >= b.y && x <= b.x + b.width && y <= b.y + b.height);
  const structureIn = (zone: Box) => {
    const points = ANCHOR_SIZE / ANCHOR_STEP, left = zone.x + 4 - half, top = zone.y + 4 - half;
    const columns = Math.max(0, Math.floor(zone.width / ANCHOR_STEP)) + points, rows = Math.max(0, Math.floor(zone.height / ANCHOR_STEP)) + points;
    const W = columns + 1, value = new Int16Array(W * (rows + 1)), along = new Float64Array(W * (rows + 1)), down = new Float64Array(W * (rows + 1));
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) {
      const x = left + i * ANCHOR_STEP, y = top + j * ANCHOR_STEP;
      value[j * W + i] = written(x, y) ? -1 : at(x, y);
    }
    for (let j = 0; j < rows; j++) {
      let across = 0, below = 0;
      for (let i = 0; i < columns; i++) {
        const k = j * W + i, v = value[k];
        if (v >= 0 && value[k + 1] >= 0) across += Math.abs(value[k + 1] - v);
        if (v >= 0 && value[k + W] >= 0) below += Math.abs(value[k + W] - v);
        along[k + W + 1] = along[k + 1] + across; down[k + W + 1] = down[k + 1] + below;
      }
    }
    return (cx: number, cy: number) => {
      const i = Math.round((cx - half - left) / ANCHOR_STEP), from = Math.round((cy - half - top) / ANCHOR_STEP) * W + i, to = from + points * W;
      const total = (s: Float64Array) => s[to + points] - s[from + points] - s[to] + s[from];
      return Math.min(total(along), total(down));
    };
  };
  const windows: AnchorWindow[] = [];
  for (const { corner, zones } of corners) {
    type Spot = { x: number; y: number; score: number };
    let best = null as Spot | null;
    for (const zone of zones) {
      const structure = structureIn(zone);
      for (let y = zone.y + 4; y <= zone.y + zone.height - 4; y += 4) for (let x = zone.x + 4; x <= zone.x + zone.width - 4; x += 4) {
        const window = { x: x - half, y: y - half, width: ANCHOR_SIZE, height: ANCHOR_SIZE };
        if (window.x < 0 || window.y < 0 || window.x + window.width > width || window.y + window.height > height || skip.some((b) => overlaps(b, window))) continue;
        const score = structure(x, y);
        if (score >= ANCHOR_STRUCTURE && (!best || score > best.score)) best = { x, y, score };
      }
      if (best) break;
    }
    const chosen: Spot | null = best;
    if (!chosen) continue;
    const points: Point[] = [], values: number[] = [];
    for (let y = chosen.y - half; y < chosen.y + half; y += ANCHOR_STEP) for (let x = chosen.x - half; x < chosen.x + half; x += ANCHOR_STEP) {
      if (written(x, y)) continue;
      points.push({ x, y });
      values.push(at(x, y));
    }
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
    const norm = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0)) || 1;
    windows.push({ corner, centre: { x: chosen.x, y: chosen.y }, points, values: Float32Array.from(values, (v) => (v - mean) / norm) });
  }
  const byKey = anchorCache.get(printed) ?? new Map<string, AnchorWindow[]>();
  byKey.set(key, windows);
  anchorCache.set(printed, byKey);
  return windows;
}

function findAnchor(grey: Uint8Array, photo: { width: number; height: number }, window: AnchorWindow, place: (p: Point) => Point, reach: number): { at: Point; offset: Point } | null {
  const spots = window.points.map(place);
  const sample = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= photo.width - 1 || y >= photo.height - 1) return NaN;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * photo.width + x0;
    return (grey[i] * (1 - fx) + grey[i + 1] * fx) * (1 - fy) + (grey[i + photo.width] * (1 - fx) + grey[i + photo.width + 1] * fx) * fy;
  };
  const n = spots.length, values = new Float64Array(n);
  const score = (ox: number, oy: number) => {
    let sum = 0;
    for (let k = 0; k < spots.length; k++) {
      const v = sample(spots[k].x + ox, spots[k].y + oy);
      if (Number.isNaN(v)) return -1;
      values[k] = v;
      sum += v;
    }
    const mean = sum / spots.length;
    let dot = 0, norm = 0;
    for (let k = 0; k < spots.length; k++) { const d = values[k] - mean; dot += d * window.values[k]; norm += d * d; }
    return norm > 0 ? dot / Math.sqrt(norm) : -1;
  };
  let roughSum = 0, roughSquares = 0, roughCount = 0;
  for (let k = 0; k < n; k += ROUGH_SHARE) { roughSum += window.values[k]; roughSquares += window.values[k] ** 2; roughCount++; }
  const roughNorm = Math.sqrt(roughSquares - roughSum * roughSum / roughCount) || 1;
  let best = { x: 0, y: 0, score: -1 };
  const coarse = Math.max(1, Math.round(reach / 24));
  const W = photo.width, index = new Int32Array(n), fx = new Float64Array(n), fy = new Float64Array(n), wanted = Float64Array.from(window.values);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let k = 0; k < n; k++) {
    const { x, y } = spots[k], x0 = Math.floor(x), y0 = Math.floor(y);
    index[k] = y0 * W + x0; fx[k] = x - x0; fy[k] = y - y0;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const wholeScore = (ox: number, oy: number, every = 1) => {
    if (!(minX + ox >= 0 && minY + oy >= 0 && maxX + ox < W - 1 && maxY + oy < photo.height - 1)) return -1;
    const moved = oy * W + ox;
    let sum = 0, squares = 0, dot = 0, read = 0, wantedSum = 0;
    for (let k = 0; k < n; k += every) {
      const i = index[k] + moved, ax = fx[k], ay = fy[k];
      const top = grey[i] + (grey[i + 1] - grey[i]) * ax, bottom = grey[i + W] + (grey[i + W + 1] - grey[i + W]) * ax;
      const v = top + (bottom - top) * ay;
      sum += v; squares += v * v; dot += v * wanted[k]; wantedSum += wanted[k]; read++;
    }
    const norm = squares - sum * sum / read;
    return norm > 1e-6 ? (dot - wantedSum * sum / read) / Math.sqrt(norm) : -1;
  };
  const steps = Math.floor(2 * reach / coarse) + 1, rough = new Float64Array(steps * steps);
  let roughBest = -Infinity;
  for (let j = 0, k = 0; j < steps; j++) for (let i = 0; i < steps; i++, k++) {
    rough[k] = wholeScore(i * coarse - reach, j * coarse - reach, ROUGH_SHARE) / roughNorm;
    if (rough[k] > roughBest) roughBest = rough[k];
  }
  for (let j = 0, k = 0; j < steps; j++) for (let i = 0; i < steps; i++, k++) {
    if (rough[k] < roughBest - ROUGH_MARGIN) continue;
    const ox = i * coarse - reach, oy = j * coarse - reach, v = wholeScore(ox, oy);
    if (v > best.score) best = { x: ox, y: oy, score: v };
  }
  for (const step of [coarse / 2, 0.5, 0.25]) {
    const from = best;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const v = score(from.x + dx * step, from.y + dy * step);
      if (v > best.score) best = { x: from.x + dx * step, y: from.y + dy * step, score: v };
    }
  }
  if (best.score < ANCHOR_MATCH) return null;
  const centre = place(window.centre);
  return { at: { x: centre.x + best.x, y: centre.y + best.y }, offset: { x: best.x, y: best.y } };
}

export function anchoredFit<R>(o: {
  printed: Raster; printedGrey: () => Uint8Array; photo: { width: number; height: number }; photoGrey: Uint8Array;
  layout: AnchorLayout; writing: readonly Box[]; page: { width: number; height: number }; details: ScanCalibrationDetails;
  place: (p: Point) => Point; qr: readonly Pair[];
  fit: (pairs: readonly Pair[], weights: readonly number[]) => { place: (p: Point) => Point; result: R } | null;
}): R | null {
  const windows = anchorWindows(o.printed, o.printedGrey, o.layout.anchors, [o.layout.qr], o.writing);
  const widthIn = (place: (p: Point) => Point) => distance(place({ x: 0, y: o.page.height / 2 }), place({ x: o.page.width, y: o.page.height / 2 }));
  let place = o.place, result: R | null = null;
  for (let round = 0; round < ANCHOR_ROUNDS; round++) {
    const reach = Math.max(8, Math.round((round === 0 ? ANCHOR_REACH : ANCHOR_REACH / 3) * widthIn(place)));
    const found = windows.flatMap((w) => { const f = findAnchor(o.photoGrey, o.photo, w, place, reach); return f ? [{ from: w.centre, to: f.at }] : []; });
    o.details.anchors = { windows: windows.length, found: found.length, worst: null };
    if (found.length < windows.length || windows.length < o.layout.anchors.length) return null;
    const next = o.fit([...o.qr, ...found], [...o.qr.map(() => 1), ...found.map(() => 2)]);
    if (!next) return null;
    ({ place, result } = next);
  }
  const residuals = windows.map((w) => findAnchor(o.photoGrey, o.photo, w, place, Math.max(4, Math.ceil(2 * ANCHOR_RESIDUAL))));
  const worst = Math.max(...residuals.map((r) => (r ? Math.hypot(r.offset.x, r.offset.y) : Infinity)));
  o.details.anchors = { windows: windows.length, found: residuals.filter(Boolean).length, worst: Number.isFinite(worst) ? Math.round(worst * 10) / 10 : null };
  return worst <= ANCHOR_RESIDUAL ? result : null;
}
