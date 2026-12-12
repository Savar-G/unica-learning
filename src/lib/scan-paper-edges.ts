import type { Point } from "@/lib/workbook-print-contract";

/** A visible paper edge supplies a line constraint when several points agree on its position. */
export function paperEdges(photo: { width: number; height: number }, grey: (x: number, y: number) => number, at: (p: Point) => Point, page: { width: number; height: number }, options = { contrast: 20, sampleReach: 4 }) {
  const { width, height } = page;
  const sides = [
    { x: 0, y: 0, dx: width, dy: 0, nx: 0, ny: 1 },
    { x: width, y: 0, dx: 0, dy: height, nx: -1, ny: 0 },
    { x: 0, y: height, dx: width, dy: 0, nx: 0, ny: -1 },
    { x: 0, y: 0, dx: 0, dy: height, nx: 1, ny: 0 },
  ];
  const reach = Math.min(32, Math.max(8, Math.round(photo.width * 0.015)));
  return sides.flatMap(({ x, y, dx, dy, nx, ny }) => {
    const samples = [0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85].flatMap((f) => {
      const from = { x: x + f * dx, y: y + f * dy };
      const p = at(from), inside = at({ x: from.x + 16 * nx, y: from.y + 16 * ny });
      const length = Math.hypot(inside.x - p.x, inside.y - p.y);
      if (!Number.isFinite(length) || length === 0) return [];
      const n = { x: (inside.x - p.x) / length, y: (inside.y - p.y) / length };
      let strongest = options.contrast, first = 0, last = 0;
      for (let d = -reach; d <= reach; d++) {
        const u = p.x + d * n.x, v = p.y + d * n.y;
        if (Math.min(u, v, photo.width - u, photo.height - v) < Math.max(7, options.sampleReach + 1)) continue;
        const contrast = grey(u + options.sampleReach * n.x, v + options.sampleReach * n.y) - grey(u - options.sampleReach * n.x, v - options.sampleReach * n.y);
        if (contrast > strongest) { strongest = contrast; first = d; last = d; }
        else if (contrast === strongest && d === last + 1) last = d;
      }
      const shift = (first + last) / 2;
      return strongest > options.contrast && Math.abs(shift) < reach ? [{ from, to: { x: p.x + shift * n.x, y: p.y + shift * n.y }, shift }] : [];
    });
    const middle = samples.map((p) => p.shift).sort((a, b) => a - b)[samples.length >> 1];
    const aligned = samples.filter((p) => Math.abs(p.shift - middle) <= 4);
    return aligned.length >= 5 ? aligned : [];
  });
}

interface PaperPhoto { width: number; height: number }
interface PaperPair { from: Point; to: Point }

const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

export function paperChroma(data: Uint8Array, at: number) {
  const red = data[at], blue = data[at + 2];
  return 400 * (blue - red) / (1 + red + blue);
}

type PaperPixels = PaperPhoto & { channels: number; data: Uint8Array };

function paperThumbnail(photo: PaperPixels, grey: Uint8Array) {
  const step = Math.max(1, Math.ceil(Math.max(photo.width, photo.height) / 480));
  const width = Math.ceil(photo.width / step), height = Math.ceil(photo.height / step);
  const raster = new Uint8Array(width * height), chroma = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let l = 0, c = 0, count = 0;
    for (let py = y * step; py < Math.min(photo.height, (y + 1) * step); py += 2) {
      for (let px = x * step; px < Math.min(photo.width, (x + 1) * step); px += 2) {
        const at = py * photo.width + px;
        l += grey[at];
        if (photo.channels === 3) c += paperChroma(photo.data, at * 3);
        count++;
      }
    }
    raster[y * width + x] = l / count;
    chroma[y * width + x] = c / count;
  }
  return { step, width, height, luma: raster, chroma };
}

interface EdgeLine { nx: number; ny: number; at: number; score: number }
const intersection = (a: EdgeLine, b: EdgeLine): Point => {
  const det = a.nx * b.ny - a.ny * b.nx;
  return { x: (a.at * b.ny - a.ny * b.at) / det, y: (a.nx * b.at - a.at * b.nx) / det };
};

/** Long edges in the thumbnail. Luminance finds paper on dark surfaces; chroma finds white paper on warm surfaces. */
function edgeLines(photo: PaperPixels, grey: Uint8Array) {
  const { step, width, height, luma, chroma } = paperThumbnail(photo, grey);
  const span = Math.ceil(Math.hypot(width, height)), bins = span * 2 + 1, angles = 180;
  const normals = Array.from({ length: angles }, (_, i) => ({ x: Math.cos(i * Math.PI / 90), y: Math.sin(i * Math.PI / 90) }));
  const votes = new Float32Array(angles * bins);
  const add = (x: number, y: number, dx: number, dy: number, cap: number) => {
    const mag = Math.hypot(dx, dy);
    if (mag < 0.8) return;
    const dir = Math.round(Math.atan2(dy, dx) * 90 / Math.PI);
    const weight = Math.min(mag, cap) / cap;
    for (let d = -10; d <= 10; d++) {
      const angle = (dir + d + angles) % angles;
      const n = normals[angle];
      const bin = Math.round(x * n.x + y * n.y) + span;
      votes[angle * bins + bin] += weight;
    }
  };
  for (let y = 3; y < height - 3; y++) for (let x = 3; x < width - 3; x++) {
    const i = y * width + x;
    add(x, y, (luma[i + 2] - luma[i - 2]) / 4, (luma[i + 2 * width] - luma[i - 2 * width]) / 4, 6);
    if (photo.channels === 3) add(x, y, chroma[i + 2] - chroma[i - 2], chroma[i + 2 * width] - chroma[i - 2 * width], 3);
  }
  const lines: EdgeLine[] = [];
  for (let angle = 0; angle < angles; angle++) {
    const n = normals[angle], offset = angle * bins;
    for (let i = 1; i < bins - 1; i++) {
      const score = votes[offset + i];
      if (score < 18 || score < votes[offset + i - 1] || score <= votes[offset + i + 1]) continue;
      lines.push({ nx: n.x, ny: n.y, at: (i - span + (n.x + n.y) / 2) * step, score });
    }
  }
  return lines.sort((a, b) => b.score - a.score);
}

/**
 * Assemble edges in clockwise page order. With a decoded code, its orientation and relative position limit
 * each side independently. Paper can extend just outside the image, but every proposed line needs pixel support.
 */
export function paperEdgeOutlines(photo: PaperPixels, grey: Uint8Array, page: PaperPhoto, qr: readonly PaperPair[]) {
  const [a, b, , d] = qr;
  const s = Math.hypot(b.to.x - a.to.x, b.to.y - a.to.y);
  const t = Math.hypot(d.to.x - a.to.x, d.to.y - a.to.y);
  if (s < 10 || t < 10 || cross(a.to, b.to, d.to) <= 0) return [];
  const u = { x: (b.to.x - a.to.x) / s, y: (b.to.y - a.to.y) / s };
  const v = { x: (d.to.x - a.to.x) / t, y: (d.to.y - a.to.y) / t };
  const mid = { x: (b.to.x + d.to.x) / 2, y: (b.to.y + d.to.y) / 2 };
  const origin = { x: (b.from.x + d.from.x) / 2, y: (b.from.y + d.from.y) / 2 };
  const sx = s / Math.hypot(b.from.x - a.from.x, b.from.y - a.from.y);
  const sy = t / Math.hypot(d.from.x - a.from.x, d.from.y - a.from.y);
  const lines = edgeLines(photo, grey);
  const intervals = [
    { nx: v.x, ny: v.y, distance: origin.y * sy, near: false },
    { nx: -u.x, ny: -u.y, distance: (page.width - origin.x) * sx, near: origin.x > page.width / 2 },
    { nx: -v.x, ny: -v.y, distance: (page.height - origin.y) * sy, near: true },
    { nx: u.x, ny: u.y, distance: origin.x * sx, near: origin.x < page.width / 2 },
  ];
  const candidates = intervals.map(({ nx, ny, distance, near }) => {
    const selected: EdgeLine[] = [];
    for (const line of lines) {
      const angle = line.nx * nx + line.ny * ny;
      if (angle < Math.cos(Math.PI / 6)) continue;
      const actual = mid.x * line.nx + mid.y * line.ny - line.at;
      if (actual < (near ? 0.62 : 0.38) * distance || actual > (near ? 1.38 : 1.25) * distance) continue;
      if (selected.some((other) => Math.abs(line.at - other.at) < 14 && line.nx * other.nx + line.ny * other.ny > 0.998)) continue;
      selected.push(line);
      if (selected.length >= (near ? 9 : 13)) break;
    }
    return selected;
  });

  const outlines: { outline: Point[]; score: number }[] = [];
  const maxOut = Math.min(photo.width, photo.height) * 0.17;
  const [top, right, bottom, left] = candidates;
  const cornerInReach = (p: Point) => p.x >= -maxOut && p.y >= -maxOut && p.x <= photo.width + maxOut && p.y <= photo.height + maxOut;
  for (const a of top) for (const b of right) {
    const tr = intersection(a, b);
    if (!cornerInReach(tr)) continue;
    for (const c of bottom) {
      const br = intersection(b, c);
      if (!cornerInReach(br)) continue;
      for (const d of left) {
        const tl = intersection(d, a), bl = intersection(c, d);
        if (!cornerInReach(tl) || !cornerInReach(bl)) continue;
        const outline = [tl, tr, br, bl];
        if (outline.some((p, i) => cross(p, outline[(i + 1) % 4], outline[(i + 2) % 4]) <= 0)) continue;
        outlines.push({ outline, score: [a, b, c, d].reduce((sum, line) => sum + Math.log(line.score), 0) });
      }
    }
  }
  return outlines.sort((a, b) => b.score - a.score);
}

/** Isolated sheet candidates for QR intake, before a decoded code can supply the page orientation. */
export function isolatedPaperOutlines(photo: PaperPixels, grey: Uint8Array) {
  const minSize = Math.min(photo.width, photo.height), maxOut = minSize * 0.12;
  const lines: EdgeLine[] = [];
  for (const line of edgeLines(photo, grey)) {
    if (lines.some((other) => Math.abs(line.at - other.at) < minSize * 0.018 && line.nx * other.nx + line.ny * other.ny > 0.997)) continue;
    lines.push(line);
    if (lines.length === 90) break;
  }
  const area = photo.width * photo.height;
  const found: { outline: Point[]; score: number }[] = [];
  const inReach = (p: Point) => p.x >= -maxOut && p.y >= -maxOut && p.x <= photo.width + maxOut && p.y <= photo.height + maxOut;
  const next = lines.map((a, i) => lines.flatMap((b, j) => {
    const cross = a.nx * b.ny - a.ny * b.nx;
    if (cross < 0.65) return [];
    const point = intersection(a, b);
    return inReach(point) ? [{ i, j, point }] : [];
  }));
  for (let i = 0; i < lines.length; i++) for (const ab of next[i]) {
    if (ab.j <= i) continue;
    for (const bc of next[ab.j]) {
      if (bc.j <= i || (lines[i].nx * lines[bc.j].nx + lines[i].ny * lines[bc.j].ny) > -0.75) continue;
      const side = Math.hypot(ab.point.x - bc.point.x, ab.point.y - bc.point.y);
      if (side < minSize * 0.25) continue;
      for (const cd of next[bc.j]) {
        if (cd.j <= i || (lines[ab.j].nx * lines[cd.j].nx + lines[ab.j].ny * lines[cd.j].ny) > -0.75) continue;
        const da = intersection(lines[cd.j], lines[i]);
        if (!inReach(da)) continue;
        const outline = [da, ab.point, bc.point, cd.point];
        const turns = outline.map((p, j) => cross(p, outline[(j + 1) % 4], outline[(j + 2) % 4]));
        if (turns.some((v) => v <= 0)) continue;
        const surface = (turns[0] + turns[2]) / 2;
        if (surface < area * 0.15 || surface > area * 1.05) continue;
        const lengths = outline.map((p, j) => Math.hypot(p.x - outline[(j + 1) % 4].x, p.y - outline[(j + 1) % 4].y));
        const aspect = (lengths[0] + lengths[2]) / (lengths[1] + lengths[3]);
        if (aspect < 0.43 || aspect > 2.33 || lengths.some((v, j) => v < lengths[(j + 2) % 4] * 0.45)) continue;
        const alignment = [i, ab.j, bc.j, cd.j].reduce((s, j) => s + Math.log(lines[j].score), 0);
        found.push({ outline, score: alignment + Math.log(surface / area) });
      }
    }
  }
  const isolated: Point[][] = [];
  for (const { outline } of found.sort((a, b) => b.score - a.score)) {
    if (isolated.some((prior) => prior.some((_, r) => prior.every((p, j) => Math.hypot(p.x - outline[(j + r) % 4].x, p.y - outline[(j + r) % 4].y) < minSize * 0.045)))) continue;
    isolated.push(outline);
    if (isolated.length === 12) break;
  }
  return isolated;
}
