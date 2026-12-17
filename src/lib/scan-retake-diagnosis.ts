import type { RetakeCause } from "@/lib/scan-retake-cause";
import { photoPaperOutlines } from "@/lib/scan-qr-outline";
import { paperEdges } from "@/lib/scan-paper-edges";
import { applyTransform, perspectiveTransform, toGrey, type Raster, type Transform } from "@/lib/scan-raster";
import type { Point } from "@/lib/workbook-print-contract";

type Size = { width: number; height: number };
type GreyPhoto = Size & { grey: Uint8Array };

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const percentile = (values: number[], fraction: number) =>
  values.sort((a, b) => a - b)[Math.floor((values.length - 1) * fraction)];

function inside(photo: Size, p: Point, margin = 0) {
  return p.x >= margin && p.y >= margin && p.x < photo.width - margin && p.y < photo.height - margin;
}

function sample(photo: GreyPhoto, p: Point) {
  return photo.grey[Math.floor(p.y) * photo.width + Math.floor(p.x)];
}

/** Bright paper within each tile, sampled in page coordinates to exclude the desk and most ink. */
function paperLight(photo: GreyPhoto, page: Size, map: Transform) {
  const tiles: number[] = [];
  for (let row = 0; row < 8; row++) for (let col = 0; col < 6; col++) {
    const light: number[] = [];
    for (let y = 1; y < 9; y++) for (let x = 1; x < 9; x++) {
      const p = applyTransform(map, { x: page.width * (col + x / 10) / 6, y: page.height * (row + y / 10) / 8 });
      if (inside(photo, p)) light.push(sample(photo, p));
    }
    tiles.push(light.length >= 48 ? percentile(light, 0.85) : NaN);
  }
  return tiles;
}

/** Defocus spreads an otherwise high-contrast paper boundary over several native pixels on both axes. */
function blurredPaper(photo: GreyPhoto, page: Size, outline: readonly Point[]) {
  if (!outline.every((p) => inside(photo, p, 12))) return false;
  const map = perspectiveTransform([{ x: 0, y: 0 }, { x: page.width, y: 0 },
    { x: page.width, y: page.height }, { x: 0, y: page.height }], outline);
  if (!map) return false;
  const grey = (x: number, y: number) => sample(photo, { x, y });
  const place = (p: Point) => applyTransform(map, p);
  const edges = paperEdges(photo, grey, place, page, { contrast: 40, sampleReach: 8 });
  const sides: Record<string, number[]> = { left: [], right: [], top: [], bottom: [] };
  for (const { from, to } of edges) {
    const vertical = from.x === 0 || from.x === page.width;
    const inner = place({
      x: from.x + (vertical ? from.x === 0 ? 12 : -12 : 0),
      y: from.y + (vertical ? 0 : from.y === 0 ? 12 : -12),
    });
    const at = place(from), span = distance(inner, at);
    const dx = (inner.x - at.x) / span, dy = (inner.y - at.y) / span;
    if (!inside(photo, to, 10)) continue;
    const light = (d: number) => grey(to.x + d * dx, to.y + d * dy);
    const contrast = light(8) - light(-8);
    if (contrast < 55) continue;
    let strongest = 0;
    for (let d = -8; d < 8; d++) strongest = Math.max(strongest, light(d + 1) - light(d - 1));
    const side = vertical ? from.x === 0 ? "left" : "right" : from.y === 0 ? "top" : "bottom";
    sides[side].push(strongest / contrast);
  }
  return Object.values(sides).every((ratios) => ratios.length >= 4 && percentile(ratios, 0.8) < 0.48);
}

/** Only used after a retake. Multiple independent defects or weak evidence keep the generic instructions. */
export function diagnoseRetake(photo: GreyPhoto, page: Size, sheet?: { corners: readonly Point[]; map: Transform }, opticalOutline = sheet?.corners): RetakeCause {
  const causes: RetakeCause[] = [];
  if (sheet) {
    const clippedBy = Math.min(photo.width, photo.height) * 0.012;
    const beyond = sheet.corners.filter((p) => !inside(photo, p, -clippedBy)).length;
    if (beyond > 0 && beyond <= 2) causes.push("clipped");
    const sides = sheet.corners.map((p, i) => distance(p, sheet.corners[(i + 1) % 4]));
    if (Math.min(sides[0], sides[2]) < Math.max(sides[0], sides[2]) * 0.49 ||
        Math.min(sides[1], sides[3]) < Math.max(sides[1], sides[3]) * 0.49) causes.push("angle");

    const tiles = paperLight(photo, page, sheet.map);
    if (tiles.filter((v) => v < 105).length >= 6 && tiles.filter((v) => v >= 175).length >= 12) {
      // A local, abrupt light-to-dark boundary distinguishes a strong shadow from a gentle lighting gradient.
      const borders = tiles.filter((v, i) => v < 105 &&
        [i % 6 > 0 ? i - 1 : -1, i % 6 < 5 ? i + 1 : -1, i - 6, i + 6].some((j) => tiles[j] - v >= 65));
      if (borders.length >= 3) causes.push("shadow");
    }
    const visible = tiles.filter(Number.isFinite);
    if (visible.length >= 36 && percentile(visible, 0.9) < 100) causes.push("dark");
  } else {
    // With no reliable page map, require the entire image to be very dark, including its brightest sampled pixels.
    const light: number[] = [];
    for (let y = 0.01; y < 1; y += 0.025) for (let x = 0.01; x < 1; x += 0.025) {
      light.push(sample(photo, { x: photo.width * x, y: photo.height * y }));
    }
    if (percentile(light, 0.99) < 85) causes.push("dark");
  }
  if (opticalOutline && blurredPaper(photo, page, opticalOutline)) causes.push("blur");
  return causes.length === 1 ? causes[0] : "unknown";
}

/** Without a readable page code, only use optical evidence. There is no trusted printed-page map. */
export function diagnoseUnreadablePhoto(photo: Raster): RetakeCause {
  const grey = toGrey(photo);
  return diagnoseRetake({ ...photo, grey }, photo, undefined, photoPaperOutlines(photo, grey)[0]);
}
