import { applyTransform, toGrey, type Raster, type SheetShape, type Transform } from "@/lib/scan-raster";

interface Size { width: number; height: number }

export function summed(mask: Uint8Array, w: number, h: number): Uint32Array {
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

export function fitGrids(printed: Size & { greySums: Uint32Array; source: Size }, photoSums: Uint32Array, photo: Size, t: Transform, shape?: SheetShape, perspectiveSampling = false): { a: Float32Array; b: Float32Array } {
  const { width, height, greySums, source } = printed;
  const { halfPage, halfPhoto } = sampleReach(printed, t);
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
