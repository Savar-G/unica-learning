import { summed } from "@/lib/scan-page-grid";
import type { Box, Point } from "@/lib/workbook-print-contract";

interface Grey { width: number; height: number; data: Uint8Array | Uint8ClampedArray }
interface Finder extends Point { cell: number; seen: number }

const ROW_STEP = 3;
const DARK = 0.9;
const MAX_FINDERS = 24;
const CELL = 8;
const QUIET = 6;

function finderModule(runs: ArrayLike<number>, from: number): number | null {
  const total = runs[from] + runs[from + 1] + runs[from + 2] + runs[from + 3] + runs[from + 4], cell = total / 7;
  if (cell < 1.5) return null;
  const slack = cell * 0.7;
  return Math.abs(runs[from] - cell) <= slack && Math.abs(runs[from + 1] - cell) <= slack && Math.abs(runs[from + 2] - 3 * cell) <= 2 * slack
    && Math.abs(runs[from + 3] - cell) <= slack && Math.abs(runs[from + 4] - cell) <= slack ? cell : null;
}

function finders({ width: w, height: h, data }: Grey, sums: Uint32Array): Finder[] {
  const radius = Math.max(8, Math.round(Math.max(w, h) / 56)), row = w + 1;
  const dark = (x: number, y: number) => {
    const x0 = Math.max(0, x - radius), x1 = Math.min(w, x + radius + 1), y0 = Math.max(0, y - radius), y1 = Math.min(h, y + radius + 1);
    return data[y * w + x] * (x1 - x0) * (y1 - y0) < DARK * (sums[y1 * row + x1] - sums[y0 * row + x1] - sums[y1 * row + x0] + sums[y0 * row + x0]);
  };
  const down = (x: number, y: number, cell: number): { y: number; cell: number } | null => {
    const runs = [0, 0, 0, 0, 0], reach = Math.ceil(cell * 5);
    if (!dark(x, y)) return null;
    let top = y, bottom = y;
    while (top > 0 && y - top <= reach && dark(x, top - 1)) top--;
    while (bottom < h - 1 && bottom - y <= reach && dark(x, bottom + 1)) bottom++;
    runs[2] = bottom - top + 1;
    for (const [direction, start, near, far] of [[-1, top - 1, 1, 0], [1, bottom + 1, 3, 4]] as const) {
      let at = start;
      for (; at >= 0 && at < h && runs[near] <= reach && !dark(x, at); at += direction) runs[near]++;
      for (; at >= 0 && at < h && runs[far] <= reach && dark(x, at); at += direction) runs[far]++;
    }
    const found = finderModule(runs, 0);
    return found !== null && found < cell * 1.6 && found > cell / 1.6 ? { y: (top + bottom) / 2, cell: found } : null;
  };
  const out: Finder[] = [], runs = new Int32Array(w + 2);
  for (let y = ROW_STEP; y < h; y += ROW_STEP) {
    const y0 = Math.max(0, y - radius), y1 = Math.min(h, y + radius + 1), above = y0 * row, below = y1 * row, line = y * w;
    let count = 0, length = 0, ink = false, end = 0;
    for (let x = 0; x <= w; x++) {
      let next: boolean = !ink;
      if (x < w) {
        const x0 = x > radius ? x - radius : 0, x1 = x + radius + 1 < w ? x + radius + 1 : w;
        next = data[line + x] * (x1 - x0) * (y1 - y0) < DARK * (sums[below + x1] - sums[above + x1] - sums[below + x0] + sums[above + x0]);
      }
      if (next === ink) { length++; continue; }
      runs[count++] = length; end = x; length = 1;
      if (ink && count >= 5) {
        const cell = finderModule(runs, count - 5);
        if (cell !== null) {
          const centre = Math.round(end - runs[count - 1] - runs[count - 2] - runs[count - 3] / 2);
          const held = out.find((f) => Math.abs(f.x - centre) < 3 * cell && Math.abs(f.y - y) < 4 * cell);
          if (held) held.seen++;
          else {
            const upright = down(centre, y, cell);
            if (upright) out.push({ x: centre, y: upright.y, cell: (cell + upright.cell) / 2, seen: 1 });
          }
        }
      }
      ink = next;
    }
  }
  return out;
}

export function findQrBox(grey: Grey, sums = summed(grey.data as Uint8Array, grey.width, grey.height)): Box | null {
  const found = finders(grey, sums);
  if (found.length < 3 || found.length > MAX_FINDERS) return null;
  const codes: { at: Finder[]; cell: number; size: number }[] = [];
  for (const corner of found) for (let i = 0; i < found.length; i++) for (let j = i + 1; j < found.length; j++) {
    const a = found[i], b = found[j];
    if (a === corner || b === corner) continue;
    const cell = (corner.cell + a.cell + b.cell) / 3;
    if ([corner, a, b].some((f) => f.cell > cell * 1.5 || f.cell < cell / 1.5)) continue;
    const ax = a.x - corner.x, ay = a.y - corner.y, bx = b.x - corner.x, by = b.y - corner.y, la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (Math.max(la, lb) > 1.5 * Math.min(la, lb) || Math.min(la, lb) < 9 * cell || Math.max(la, lb) > 60 * cell) continue;
    if (Math.abs(ax * bx + ay * by) > 0.35 * la * lb) continue;
    codes.push({ at: [corner, a, b], cell, size: la * lb });
  }
  if (!codes.length) return null;
  const { at: [corner, a, b], cell } = codes.reduce((best, code) => (code.size > best.size ? code : best));
  const points = [corner, a, b, { x: a.x + b.x - corner.x, y: a.y + b.y - corner.y }], pad = (3.5 + QUIET) * cell * 1.5 + 3 * CELL;
  const snapped = (v: number) => Math.floor(v / CELL) * CELL;
  const x = Math.max(0, snapped(Math.min(...points.map((p) => p.x)) - pad)), y = Math.max(0, snapped(Math.min(...points.map((p) => p.y)) - pad));
  const right = Math.min(grey.width, snapped(Math.max(...points.map((p) => p.x)) + pad) + CELL), bottom = Math.min(grey.height, snapped(Math.max(...points.map((p) => p.y)) + pad) + CELL);
  if (right - x < 5 * CELL || bottom - y < 5 * CELL) return null;
  return codes.every((code) => code.at.every((f) => f.x >= x && f.y >= y && f.x < right && f.y < bottom)) ? { x, y, width: right - x, height: bottom - y } : null;
}
