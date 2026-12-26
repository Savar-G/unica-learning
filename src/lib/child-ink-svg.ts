import { getStroke } from "perfect-freehand";
import type { InkStroke } from "@/lib/board-history";
import { SVG_UNITS } from "@/lib/board-svg";

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type ViewBox = [x: number, y: number, w: number, h: number];

export const parseViewBox = (text: string): ViewBox | null => {
  const n = text.trim().split(/[\s,]+/).map(Number);
  return n.length === 4 && n.every(Number.isFinite) && n[2] > 0 && n[3] > 0 ? [n[0], n[1], n[2], n[3]] : null;
};

export function canvasViewBox(canvas: Box, maya: { viewBox: ViewBox; shown: Box } | null): ViewBox {
  if (canvas.width <= 0 || canvas.height <= 0) return [0, 0, SVG_UNITS, SVG_UNITS];
  if (!maya || maya.shown.width <= 0 || maya.shown.height <= 0) return [0, 0, SVG_UNITS, (SVG_UNITS * canvas.height) / canvas.width];
  const [vx, vy, vw, vh] = maya.viewBox;
  const { shown } = maya;
  const scale = Math.min(shown.width / vw, shown.height / vh);
  const left = shown.left + (shown.width - vw * scale) / 2;
  const top = shown.top + (shown.height - vh * scale) / 2;
  return [vx - (left - canvas.left) / scale, vy - (top - canvas.top) / scale, canvas.width / scale, canvas.height / scale];
}

export function toBoard(view: ViewBox, canvas: Box, clientX: number, clientY: number): [number, number] {
  const scale = canvas.width / view[2];
  return [(view[0] + (clientX - canvas.left) / scale) / SVG_UNITS, (view[1] + (clientY - canvas.top) / scale) / SVG_UNITS];
}

export const boardWidthOf = (view: ViewBox, canvas: Box) => (canvas.width / view[2]) * SVG_UNITS;

const unit = (n: number) => Math.round(n * 10) / 10;

export function inkOutline(pts: readonly (readonly [number, number, ...number[]])[], size: number, finished: boolean): string {
  if (pts.length === 0) return "";
  const outline = getStroke(
    pts.map(([x, y]) => [x * SVG_UNITS, y * SVG_UNITS]),
    { size: size * SVG_UNITS, thinning: 0.5, smoothing: 0.5, streamline: 0.4, simulatePressure: true, last: finished },
  );
  if (outline.length < 2) return "";
  const [first, ...rest] = outline;
  const parts = [`M${unit(first[0])} ${unit(first[1])}Q`];
  rest.forEach(([x, y], i) => {
    const [nx, ny] = outline[(i + 2) % outline.length];
    parts.push(`${unit(x)} ${unit(y)} ${unit((x + nx) / 2)} ${unit((y + ny) / 2)} `);
  });
  return `${parts.join("").trimEnd()}Z`;
}

export function eraserLine(pts: readonly (readonly [number, number, ...number[]])[]): string {
  if (pts.length === 0) return "";
  const line = pts.length === 1 ? [pts[0], pts[0]] : pts;
  return line.map(([x, y], i) => `${i === 0 ? "M" : "L"}${unit(x * SVG_UNITS)} ${unit(y * SVG_UNITS)}`).join("");
}

function sameCoordinates(pts: InkStroke["pts"], xy: Float64Array) {
  if (xy.length !== pts.length * 2) return false;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i][0] !== xy[2 * i] || pts[i][1] !== xy[2 * i + 1]) return false;
  }
  return true;
}

export function createInkPathCache() {
  const paths = new WeakMap<InkStroke["pts"], { width: number; erase: boolean; xy: Float64Array; d: string }>();
  return ({ pts, w, boardWidth, erase }: InkStroke) => {
    const width = w / boardWidth;
    const saved = paths.get(pts);
    if (saved && saved.width === width && saved.erase === erase && sameCoordinates(pts, saved.xy)) return saved.d;

    const d = erase ? eraserLine(pts) : inkOutline(pts, width, true);
    const xy = new Float64Array(pts.length * 2);
    pts.forEach(([x, y], i) => {
      xy[2 * i] = x;
      xy[2 * i + 1] = y;
    });
    paths.set(pts, { width, erase, xy, d });
    return d;
  };
}

export type InkLayer<T> = { ink: T[] } | { under: InkLayer<T>; erasers: T[]; ink: T[] };

export function inkLayers<T extends { erase: boolean }>(strokes: readonly T[]): InkLayer<T> {
  let layer: InkLayer<T> = { ink: [] };
  let i = 0;
  while (i < strokes.length) {
    if (!strokes[i].erase) {
      layer.ink.push(strokes[i++]);
      continue;
    }
    const erasers: T[] = [];
    while (i < strokes.length && strokes[i].erase) erasers.push(strokes[i++]);
    layer = { under: layer, erasers, ink: [] };
  }
  return layer;
}

export type CapturePoint = readonly [number, number, number];

export const CAPTURE_MAX = 1000;
export const CHUNK = 48;

export interface Capture {
  readonly chunks: readonly { readonly pts: readonly CapturePoint[] }[];
  readonly tail: readonly CapturePoint[];
  readonly count: number;
}

export const startCapture = (p: CapturePoint): Capture => ({ chunks: [], tail: [p], count: 1 });

export function addPoint(c: Capture, p: CapturePoint, minGap: number): { capture: Capture; full: boolean } {
  const last = c.tail[c.tail.length - 1];
  if (Math.hypot(p[0] - last[0], p[1] - last[1]) < minGap) return { capture: c, full: false };
  const tail = [...c.tail, p];
  const capture = tail.length > CHUNK ? { chunks: [...c.chunks, { pts: tail }], tail: [p], count: c.count + 1 } : { chunks: c.chunks, tail, count: c.count + 1 };
  return { capture, full: capture.count >= CAPTURE_MAX };
}

export function capturedPoints(c: Capture): CapturePoint[] {
  const out: CapturePoint[] = [];
  for (const part of [...c.chunks.map((k) => k.pts), c.tail]) out.push(...(out.length ? part.slice(1) : part));
  return out;
}
