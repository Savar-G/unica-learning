import jsQR from "jsqr";
import { isolatedPaperOutlines } from "@/lib/scan-paper-edges";
import { findQrBox } from "@/lib/scan-qr-find";
import { applyTransform, perspectiveTransform, toGrey, warpBox, type Raster } from "@/lib/scan-raster";
import { SCAN_LAYOUTS } from "@/lib/workbook-v2/contract";
import type { Point } from "@/lib/workbook-print-contract";

export interface FoundQr { link: string; corners: Point[]; modules: number; rectified?: true }

export function readQr(r: Raster, inversionAttempts: "dontInvert" | "attemptBoth" = "dontInvert"): FoundQr | null {
  const grey = toGrey(r);
  const rgba = new Uint8ClampedArray(r.width * r.height * 4);
  for (let i = 0; i < grey.length; i++) { rgba[4 * i] = rgba[4 * i + 1] = rgba[4 * i + 2] = grey[i]; rgba[4 * i + 3] = 255; }
  const found = jsQR(rgba, r.width, r.height, { inversionAttempts });
  return found && { link: found.data, corners: [found.location.topLeftCorner, found.location.topRightCorner, found.location.bottomRightCorner, found.location.bottomLeftCorner], modules: 17 + 4 * found.version };
}

export function readFoundQr(photo: Raster, sums?: Uint32Array): FoundQr | null {
  const data = toGrey(photo), box = findQrBox({ width: photo.width, height: photo.height, data }, sums);
  if (!box) return null;
  const { x, y, width, height } = box, part = new Uint8Array(width * height);
  for (let row = 0; row < height; row++) part.set(data.subarray((y + row) * photo.width + x, (y + row) * photo.width + x + width), row * width);
  const found = readQr({ width, height, channels: 1, data: part });
  return found && { ...found, corners: found.corners.map((c) => ({ x: x + c.x, y: y + c.y })) };
}

function sharpenQr(r: Raster): Raster {
  const { width, height, data } = r;
  const sharpened = data.slice();
  for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
    const i = y * width + x;
    const average = (data[i - 2] + data[i + 2] + data[i - 2 * width] + data[i + 2 * width]) / 4;
    sharpened[i] = Math.max(0, Math.min(255, data[i] + 2 * (data[i] - average)));
  }
  return { ...r, data: sharpened };
}

const paperOutlines = new WeakMap<Raster, Point[][]>();

export function photoPaperOutlines(photo: Raster, grey: Uint8Array) {
  const outline = paperOutlines.get(photo) ?? isolatedPaperOutlines(photo, grey);
  paperOutlines.set(photo, outline);
  return outline;
}

export function* outlinePhotoCodes(photo: Raster): Generator<FoundQr> {
  for (const found of outlineCodeReads(photo)) if (found) yield found;
}

export function* outlineCodeReads(photo: Raster): Generator<FoundQr | null> {
  const grey = toGrey(photo);
  const flat = { ...photo, channels: 1 as const, data: grey };
  const page = SCAN_LAYOUTS[3].front.paper;
  const paper = [{ x: 0, y: 0 }, { x: page.w, y: 0 }, { x: page.w, y: page.h }, { x: 0, y: page.h }];
  for (const outline of photoPaperOutlines(photo, grey)) for (let turn = 0; turn < 4; turn++) {
    const at = perspectiveTransform(paper, outline.map((_, i) => outline[(turn + i) % 4]));
    if (!at) continue;
    for (const side of ["front", "back"] as const) {
      const { x, y, w, h } = SCAN_LAYOUTS[3][side].qr;
      const reach = w * 0.8, scale = 4;
      const box = { x: x - reach, y: y - reach, width: w + 2 * reach, height: h + 2 * reach };
      const width = Math.ceil(box.width * scale), height = Math.ceil(box.height * scale);
      const rectified = warpBox(flat, at, box, { width, height });
      const read = readQr(rectified) ?? readQr(sharpenQr(rectified));
      if (!read) { yield null; continue; }
      const corners = read.corners.map((p) => applyTransform(at,
        { x: box.x + p.x * box.width / width, y: box.y + p.y * box.height / height }));
      const enoughPixels = corners.every((p, i) => {
        const next = corners[(i + 1) % 4];
        return Math.hypot(p.x - next.x, p.y - next.y) >= 2 * read.modules;
      });
      yield enoughPixels ? { ...read, rectified: true, corners } : null;
    }
  }
}
