// Far anchors of a page with no marks (scan layout 3). A page with no marks has its QR code in one corner: the code says
// where that corner is, and the print round it only loosely where the far side of a tilted page is. So each of the three
// other corners is found from a part of the page that it always prints there (the unit code, the Time field or the
// heading, "Page N", or the printed outline of an answer box): a window of the printed image is matched in the photo, and
// the page is fitted to those corners and the code. A placement that the windows do not confirm within ANCHOR_RESIDUAL is
// never used: the photo is refused for another photo, straight on.
import type { Raster } from "@/lib/scan-calibration";
import type { ScanCalibrationDetails } from "@/lib/scan-calibration-details";
import type { scanLayoutPixels } from "@/lib/workbook-print-layout";
import type { Box, Point } from "@/lib/workbook-print-contract";

type AnchorLayout = ReturnType<typeof scanLayoutPixels>;
type Pair = { from: Point; to: Point };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The side of a window of print, and the room between its samples, in page pixels. */
const ANCHOR_SIZE = 64;
const ANCHOR_STEP = 2;
/** How far inside the edge of a box for writing its window samples stop: its printed outline stays in. */
const ANCHOR_INSET = 4;
/** The least change across a window, both along and down the page: a window of one line or of blank paper cannot say where it is. */
const ANCHOR_STRUCTURE = 900;
/** How far from where the first placement puts a window it is looked for, as a share of the page's width in the photo. */
const ANCHOR_REACH = 0.045;
/** The least correlation of a window with the photo. */
const ANCHOR_MATCH = 0.6;
/** The most that a window found after the fit may stand from where the fit puts it, in photo pixels. */
export const ANCHOR_RESIDUAL = 2.5;
/** The rounds of finding the anchors and fitting the page to them and its code, each in a smaller reach. */
const ANCHOR_ROUNDS = 3;

interface AnchorWindow { corner: string; centre: Point; points: Point[]; values: Float32Array }

const anchorCache = new WeakMap<Raster, Map<string, AnchorWindow[]>>();

/** The window of each corner: the one with the most change, both ways, in the first zone of the corner that has one. */
function anchorWindows(printed: Raster, toGrey: () => Uint8Array, corners: AnchorLayout["anchors"], skip: readonly Box[], writing: readonly Box[]): AnchorWindow[] {
  const key = JSON.stringify([corners, skip, writing]);
  const held = anchorCache.get(printed)?.get(key);
  if (held) return held;
  const grey = toGrey(), { width, height } = printed, half = ANCHOR_SIZE / 2;
  const at = (x: number, y: number) => grey[Math.min(height - 1, Math.max(0, Math.round(y))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))];
  // The inside of a box for writing is never sampled: the child's writing goes there. Its printed outline is.
  const blank = writing.map((b) => ({ x: b.x + ANCHOR_INSET, y: b.y + ANCHOR_INSET, width: b.width - 2 * ANCHOR_INSET, height: b.height - 2 * ANCHOR_INSET }));
  const written = (x: number, y: number) => blank.some((b) => x >= b.x && y >= b.y && x <= b.x + b.width && y <= b.y + b.height);
  const structure = (cx: number, cy: number) => {
    let along = 0, down = 0;
    for (let y = cy - half; y < cy + half; y += ANCHOR_STEP) for (let x = cx - half; x < cx + half; x += ANCHOR_STEP) {
      if (written(x, y)) continue;
      if (!written(x + ANCHOR_STEP, y)) along += Math.abs(at(x + ANCHOR_STEP, y) - at(x, y));
      if (!written(x, y + ANCHOR_STEP)) down += Math.abs(at(x, y + ANCHOR_STEP) - at(x, y));
    }
    return Math.min(along, down);
  };
  const windows: AnchorWindow[] = [];
  for (const { corner, zones } of corners) {
    type Spot = { x: number; y: number; score: number };
    let best = null as Spot | null;
    for (const zone of zones) {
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

/** Where `window` is in the photo, near where `place` puts it: the best correlation of its print with the photo, or null. */
function findAnchor(grey: Uint8Array, photo: { width: number; height: number }, window: AnchorWindow, place: (p: Point) => Point, reach: number): { at: Point; offset: Point } | null {
  const spots = window.points.map(place);
  const sample = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= photo.width - 1 || y >= photo.height - 1) return NaN;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * photo.width + x0;
    return (grey[i] * (1 - fx) + grey[i + 1] * fx) * (1 - fy) + (grey[i + photo.width] * (1 - fx) + grey[i + photo.width + 1] * fx) * fy;
  };
  const values = new Float64Array(spots.length);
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
  let best = { x: 0, y: 0, score: -1 };
  const coarse = Math.max(1, Math.round(reach / 24));
  for (let oy = -reach; oy <= reach; oy += coarse) for (let ox = -reach; ox <= reach; ox += coarse) {
    const v = score(ox, oy);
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

/**
 * The page placed by its code and its far anchors, confirmed: each anchor found within ANCHOR_RESIDUAL of where the
 * placement puts it, one in each of the three corners away from the code. `place` is the first placement; `fit` maps the
 * pairs of page and photo points with their weights, and says where the new map puts a page point and what it is. Null
 * when the photo cannot confirm a placement.
 */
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
    // The anchors and the code alone decide the map: the patches of print came from the first placement, off at the far side.
    const next = o.fit([...o.qr, ...found], [...o.qr.map(() => 1), ...found.map(() => 2)]);
    if (!next) return null;
    ({ place, result } = next);
  }
  // The check: where the anchors are now against where the placement puts them.
  const residuals = windows.map((w) => findAnchor(o.photoGrey, o.photo, w, place, Math.max(4, Math.ceil(2 * ANCHOR_RESIDUAL))));
  const worst = Math.max(...residuals.map((r) => (r ? Math.hypot(r.offset.x, r.offset.y) : Infinity)));
  o.details.anchors = { windows: windows.length, found: residuals.filter(Boolean).length, worst: Number.isFinite(worst) ? Math.round(worst * 10) / 10 : null };
  return worst <= ANCHOR_RESIDUAL ? result : null;
}
