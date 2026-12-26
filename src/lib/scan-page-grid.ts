import { applyTransform, toGrey, type Raster, type SheetShape, type Transform } from "@/lib/scan-raster";

interface Size { width: number; height: number }

export function summed(mask: Uint8Array, w: number, h: number): Uint32Array {
  const sums = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0, from = 0, to = w + 2; y < h; y++, to++) {
    let row = 0;
    for (let x = 0; x < w; x++, from++, to++) {
      row += mask[from];
      sums[to] = sums[to - w - 1] + row;
    }
  }
  return sums;
}

export function boxMean(sums: Uint32Array, w: number, h: number, x0f: number, y0f: number, x1f: number, y1f: number): number {
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(x0f))), x1 = Math.max(x0 + 1, Math.min(w, Math.ceil(x1f)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(y0f))), y1 = Math.max(y0 + 1, Math.min(h, Math.ceil(y1f)));
  return (sums[y1 * (w + 1) + x1] + sums[y0 * (w + 1) + x0] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
}

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

function sampleReach({ width, height }: Size, t: Transform) {
  const pageWidth = width * 2, pageHeight = height * 2;
  const scale = (distance(applyTransform(t, { x: 0, y: 0 }), applyTransform(t, { x: pageWidth, y: 0 }))
    + distance(applyTransform(t, { x: 0, y: pageHeight }), applyTransform(t, { x: pageWidth, y: pageHeight }))) / (2 * pageWidth);
  const halfPage = Math.max(1, 0.5 / Math.max(scale, 1e-6));
  return { halfPage, halfPhoto: Math.max(0.5, halfPage * scale) };
}

export function fitGrids(printed: Size & { greySums: Uint32Array; source: Size }, photoSums: Uint32Array, photo: Size, t: Transform, shape?: SheetShape, perspectiveSampling = false, only?: { left: number; top: number; right: number; bottom: number }): { a: Float32Array; b: Float32Array } {
  const { width, height, greySums, source } = printed;
  const { halfPage, halfPhoto } = sampleReach(printed, t);
  const evenly = perspectiveSampling ? null : printedGridAt(printed, halfPage);
  const a = evenly ?? new Float32Array(width * height), b = new Float32Array(width * height);
  const [t0, t1, t2, t3, t4, t5, t6, t7, t8] = t;
  const W = photo.width, H = photo.height, row = W + 1;
  const left0 = Math.max(0, only?.left ?? 0), right0 = Math.min(width, only?.right ?? width), bottom0 = Math.min(height, only?.bottom ?? height);
  for (let y = Math.max(0, only?.top ?? 0); y < bottom0; y++) {
    const py = y * 2 + 1;
    for (let x = left0, to = y * width + left0; x < right0; x++, to++) {
      const px = x * 2 + 1;
      let sx = px, sy = py;
      if (shape) { const p = shape(px, py); sx = p.x; sy = p.y; }
      const w = t6 * sx + t7 * sy + t8;
      const u = (t0 * sx + t1 * sy + t2) / w, v = (t3 * sx + t4 * sy + t5) / w;
      if (!evenly) {
        const halfX = Math.max(1, 0.75 * Math.abs(w) / Math.hypot(t0 - u * t6, t3 - v * t6));
        const halfY = Math.max(1, 0.75 * Math.abs(w) / Math.hypot(t1 - u * t7, t4 - v * t7));
        a[to] = boxMean(greySums, source.width, source.height, px - halfX, py - halfY, px + halfX, py + halfY);
      }
      const left = u - halfPhoto, top = v - halfPhoto, right = u + halfPhoto, bottom = v + halfPhoto;
      if (left >= 0 && top >= 0 && right <= W && bottom <= H) {
        const x0 = left | 0, y0 = top | 0, x1 = Math.ceil(right), y1 = Math.ceil(bottom), above = y0 * row, below = y1 * row;
        b[to] = (photoSums[below + x1] + photoSums[above + x0] - photoSums[above + x1] - photoSums[below + x0]) / ((x1 - x0) * (y1 - y0));
      } else b[to] = boxMean(photoSums, W, H, left, top, right, bottom);
    }
  }
  return { a, b };
}

const printedGrids = new WeakMap<Uint32Array, Map<number, Float32Array>>();

function printedGridAt({ width, height, greySums, source }: Size & { greySums: Uint32Array; source: Size }, half: number): Float32Array {
  const grids = printedGrids.get(greySums) ?? new Map<number, Float32Array>();
  printedGrids.set(greySums, grids);
  const held = grids.get(half);
  if (held) return held;
  const out = new Float32Array(width * height), row = source.width + 1;
  const x0 = new Int32Array(width), x1 = new Int32Array(width);
  for (let x = 0; x < width; x++) {
    x0[x] = Math.max(0, Math.min(source.width - 1, Math.floor(x * 2 + 1 - half)));
    x1[x] = Math.max(x0[x] + 1, Math.min(source.width, Math.ceil(x * 2 + 1 + half)));
  }
  for (let y = 0, to = 0; y < height; y++) {
    const y0 = Math.max(0, Math.min(source.height - 1, Math.floor(y * 2 + 1 - half))), y1 = Math.max(y0 + 1, Math.min(source.height, Math.ceil(y * 2 + 1 + half)));
    const above = y0 * row, below = y1 * row;
    for (let x = 0; x < width; x++, to++) {
      const l = x0[x], r = x1[x];
      out[to] = (greySums[below + r] + greySums[above + l] - greySums[above + r] - greySums[below + l]) / ((r - l) * (y1 - y0));
    }
  }
  grids.set(half, out);
  return out;
}

const SUMS_LIMIT = 0xffffffff;

export function halved(values: Uint8Array, source: Size): Float32Array {
  const { width: w, height: h } = source, width = Math.floor(w / 2), height = Math.floor(h / 2);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0, to = y * width, at = y * 2 * w; x < width; x++, to++, at += 2) {
      out[to] = (values[at] + values[at + 1] + values[at + w] + values[at + w + 1]) / 4;
    }
  }
  return out;
}

export function pageGrid(page: Raster, t?: Transform): Float32Array {
  const { width: w, height: h } = page, grey = toGrey(page), size = { width: Math.floor(w / 2), height: Math.floor(h / 2) };
  const { halfPage } = t ? sampleReach(size, t) : { halfPage: 1 };
  if (halfPage === 1 && w * h * 255 <= SUMS_LIMIT) return halved(grey, page);
  const sums = summed(grey, w, h), out = new Float32Array(size.width * size.height);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const px = x * 2 + 1, py = y * 2 + 1;
    out[y * size.width + x] = boxMean(sums, w, h, px - halfPage, py - halfPage, px + halfPage, py + halfPage);
  }
  return out;
}
