import type { Box, Point } from "@/lib/workbook-print-contract";

export interface Raster {
  width: number;
  height: number;
  channels: 1 | 3;
  data: Uint8Array;
}

export type Transform = [number, number, number, number, number, number, number, number, number];

export type SheetShape = (x: number, y: number) => Point;

export function perspectiveTransform(from: readonly Point[], to: readonly Point[]): Transform | null {
  if (from.length !== 4 || to.length !== 4) return null;
  const a: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i], { x: u, y: v } = to[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    if (Math.abs(a[pivot][col]) < 1e-9) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const f = a[r][col] / a[col][col];
      if (f !== 0) for (let c = col; c < 9; c++) a[r][c] -= f * a[col][c];
    }
  }
  const h = a.map((row, i) => row[8] / row[i]);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyTransform(t: Transform, p: Point): Point {
  const w = t[6] * p.x + t[7] * p.y + t[8];
  return { x: (t[0] * p.x + t[1] * p.y + t[2]) / w, y: (t[3] * p.x + t[4] * p.y + t[5]) / w };
}

const greyCache = new WeakMap<Uint8Array, Uint8Array>();

export function toGrey(r: Raster): Uint8Array {
  const { data } = r;
  if (r.channels === 1) return data;
  const held = greyCache.get(data);
  if (held) return held;
  const out = new Uint8Array(r.width * r.height);
  for (let i = 0, j = 0; i < out.length; i++, j += 3) out[i] = (77 * data[j] + 150 * data[j + 1] + 29 * data[j + 2]) >> 8;
  greyCache.set(data, out);
  return out;
}

export function warpBox(photo: Raster, t: Transform, box: Box, out: { width: number; height: number }, shape?: SheetShape): Raster {
  const { channels, width: w, height: h, data } = photo;
  const result = new Uint8Array(out.width * out.height * channels);
  const sx = box.width / out.width, sy = box.height / out.height, stride = w * channels;
  const [t0, t1, t2, t3, t4, t5, t6, t7, t8] = t;
  for (let oy = 0, at = 0; oy < out.height; oy++) {
    const by = box.y + (oy + 0.5) * sy;
    for (let ox = 0; ox < out.width; ox++, at += channels) {
      let px = box.x + (ox + 0.5) * sx, py = by;
      if (shape) { const p = shape(px, py); px = p.x; py = p.y; }
      const d = t6 * px + t7 * py + t8;
      const u = (t0 * px + t1 * py + t2) / d - 0.5;
      const v = (t3 * px + t4 * py + t5) / d - 0.5;
      if (!(u >= 0 && v >= 0 && u < w - 1 && v < h - 1)) {
        for (let c = 0; c < channels; c++) result[at + c] = 255;
        continue;
      }
      const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, gx = 1 - fx, gy = 1 - fy;
      const i = (y0 * w + x0) * channels;
      for (let c = i, to = at; c < i + channels; c++, to++) {
        const top = data[c] * gx + data[c + channels] * fx;
        const bottom = data[c + stride] * gx + data[c + stride + channels] * fx;
        result[to] = (top * gy + bottom * fy + 0.5) | 0;
      }
    }
  }
  return { width: out.width, height: out.height, channels, data: result };
}
