import type { Box, Point } from "@/lib/workbook-print-contract";

export type Rng = () => number;
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const between = (r: Rng, min: number, max: number) => min + r() * (max - min);
export const pick = <T>(r: Rng, list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(r() * list.length))];
export const normal = (r: Rng) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

export interface Colour { width: number; height: number; data: Uint8Array }
export interface Glyph { width: number; height: number; ink: Uint8Array }
export interface Pen { colour: readonly [number, number, number]; strength: number; grain: number; width: number }

const GLYPH_SIZE = 28;
export function glyphOf(pixels: Uint8Array): Glyph | null {
  let left = GLYPH_SIZE, right = -1, top = GLYPH_SIZE, bottom = -1;
  for (let y = 0; y < GLYPH_SIZE; y++) for (let x = 0; x < GLYPH_SIZE; x++) if (pixels[y * GLYPH_SIZE + x] > 90) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (right < left || bottom - top < 6) return null;
  left = Math.max(0, left - 1); top = Math.max(0, top - 1); right = Math.min(GLYPH_SIZE - 1, right + 1); bottom = Math.min(GLYPH_SIZE - 1, bottom + 1);
  const width = right - left + 1, height = bottom - top + 1, ink = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) ink[y * width + x] = pixels[(y + top) * GLYPH_SIZE + x + left];
  return { width, height, ink };
}

const weights = (t: number) => [((-0.5 * t + 1) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1, ((-1.5 * t + 2) * t + 0.5) * t, (0.5 * t - 0.5) * t * t];
function inkAt(g: Glyph, x: number, y: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), wx = weights(x - x0), wy = weights(y - y0);
  let sum = 0;
  for (let j = 0; j < 4; j++) {
    const py = y0 + j - 1;
    if (py < 0 || py >= g.height) continue;
    for (let i = 0; i < 4; i++) {
      const px = x0 + i - 1;
      if (px >= 0 && px < g.width) sum += g.ink[py * g.width + px] * wx[i] * wy[j];
    }
  }
  return sum;
}

export class Page {
  constructor(readonly raster: Colour, readonly scale: number, readonly pen: Pen, private readonly random: Rng) {}

  private mark(x: number, y: number, alpha: number) {
    const { width, height, data } = this.raster;
    if (alpha <= 0 || x < 0 || y < 0 || x >= width || y >= height) return;
    const grain = 1 - this.pen.grain * this.random(), a = Math.min(1, alpha) * this.pen.strength * grain, at = (y * width + x) * 3;
    for (let c = 0; c < 3; c++) data[at + c] = Math.round(Math.min(data[at + c], data[at + c] * (1 - a) + this.pen.colour[c] * a));
  }

  glyph(g: Glyph, x: number, y: number, height: number, slant = 0) {
    const s = this.scale, h = height * s, k = h / g.height, w = g.width * k;
    for (let py = Math.floor(y * s) - 1; py <= y * s + h + 1; py++) {
      const lean = slant * (y * s + h / 2 - py);
      for (let px = Math.floor(x * s - Math.abs(slant) * h) - 1; px <= x * s + w + Math.abs(slant) * h + 1; px++) {
        const v = inkAt(g, (px + 0.5 - x * s - lean) / k - 0.5, (py + 0.5 - y * s) / k - 0.5);
        this.mark(px, py, (v - 70) / 90);
      }
    }
  }

  stroke(points: readonly Point[], width = this.pen.width, wobble = 0.6) {
    const s = this.scale, radius = width * s / 2;
    const bent = points.map(p => ({ x: (p.x + wobble * normal(this.random)) * s, y: (p.y + wobble * normal(this.random)) * s }));
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const p of bent) { left = Math.min(left, p.x); right = Math.max(right, p.x); top = Math.min(top, p.y); bottom = Math.max(bottom, p.y); }
    for (let py = Math.floor(top - radius) - 1; py <= bottom + radius + 1; py++) for (let px = Math.floor(left - radius) - 1; px <= right + radius + 1; px++) {
      let near = Infinity;
      for (let i = 1; i < bent.length; i++) {
        const a = bent[i - 1], b = bent[i], dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
        const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px + 0.5 - a.x) * dx + (py + 0.5 - a.y) * dy) / len));
        near = Math.min(near, Math.hypot(px + 0.5 - a.x - t * dx, py + 0.5 - a.y - t * dy));
      }
      this.mark(px, py, radius + 0.5 - near);
    }
  }
}

export type Glyphs = (char: string) => Glyph;
interface Piece { width: number; draw(x: number, base: number): void }
const DESCENDS = "gpqyj", SMALL = "acemnorsuvwxz";
const SYMBOLS: Record<string, { width: number; strokes: readonly (readonly (readonly [number, number])[])[] }> = {
  "-": { width: 0.5, strokes: [[[0.06, 0.48], [0.44, 0.46]]] },
  "+": { width: 0.6, strokes: [[[0.06, 0.48], [0.54, 0.48]], [[0.3, 0.22], [0.3, 0.74]]] },
  "=": { width: 0.6, strokes: [[[0.06, 0.38], [0.54, 0.37]], [[0.06, 0.6], [0.54, 0.6]]] },
  "×": { width: 0.6, strokes: [[[0.1, 0.25], [0.5, 0.7]], [[0.5, 0.25], [0.1, 0.7]]] },
  "÷": { width: 0.6, strokes: [[[0.06, 0.48], [0.54, 0.48]], [[0.29, 0.26], [0.31, 0.28]], [[0.29, 0.69], [0.31, 0.71]]] },
  "→": { width: 0.8, strokes: [[[0.06, 0.5], [0.72, 0.5]], [[0.52, 0.32], [0.72, 0.5], [0.52, 0.68]]] },
  "(": { width: 0.36, strokes: [[[0.3, -0.05], [0.14, 0.2], [0.09, 0.5], [0.14, 0.82], [0.3, 1.06]]] },
  ")": { width: 0.36, strokes: [[[0.06, -0.05], [0.22, 0.2], [0.27, 0.5], [0.22, 0.82], [0.06, 1.06]]] },
  ",": { width: 0.26, strokes: [[[0.16, 0.9], [0.15, 1.02], [0.05, 1.18]]] },
  ".": { width: 0.26, strokes: [[[0.11, 0.95], [0.14, 0.98]]] },
  ":": { width: 0.26, strokes: [[[0.11, 0.33], [0.14, 0.35]], [[0.11, 0.78], [0.14, 0.8]]] },
  "/": { width: 0.5, strokes: [[[0.46, -0.05], [0.06, 1.08]]] },
  "<": { width: 0.62, strokes: [[[0.54, 0.2], [0.08, 0.5], [0.54, 0.8]]] },
  ">": { width: 0.62, strokes: [[[0.08, 0.2], [0.54, 0.5], [0.08, 0.8]]] },
  "≤": { width: 0.62, strokes: [[[0.54, 0.1], [0.08, 0.4], [0.54, 0.7]], [[0.08, 0.95], [0.54, 0.94]]] },
  "≥": { width: 0.62, strokes: [[[0.08, 0.1], [0.54, 0.4], [0.08, 0.7]], [[0.08, 0.95], [0.54, 0.94]]] },
  "±": { width: 0.6, strokes: [[[0.06, 0.4], [0.54, 0.4]], [[0.3, 0.14], [0.3, 0.66]], [[0.06, 0.9], [0.54, 0.9]]] },
  i: { width: 0.3, strokes: [[[0.13, 0.4], [0.12, 0.72], [0.15, 0.95], [0.25, 0.93]], [[0.14, 0.12], [0.17, 0.15]]] },
  "′": { width: 0.2, strokes: [[[0.14, 0], [0.08, 0.2]]] },
};

export type Written = { stacked?: boolean };
function pieces(page: Page, glyphs: Glyphs, r: Rng, text: string, size: number, slant: number, style: Written): Piece[] {
  const out: Piece[] = [], gap = size * 0.09;
  const run = (inner: string, scale: number) => pieces(page, glyphs, r, inner, size * scale, slant, style);
  const total = (list: readonly Piece[]) => list.reduce((sum, p) => sum + p.width, 0);
  const drawAll = (list: readonly Piece[], x: number, base: number) => { for (const p of list) { p.draw(x, base); x += p.width; } };
  let rest = text;
  while (rest) {
    const fraction = /^(\d+)\/(\d+)/.exec(rest), power = /^\^(\d+)/.exec(rest), root = /^sqrt\(([^)]*)\)/.exec(rest);
    if (fraction && style.stacked) {
      const [top, bottom] = [run(fraction[1], 0.66), run(fraction[2], 0.66)], wide = Math.max(total(top), total(bottom)) + size * 0.16;
      out.push({ width: wide + gap, draw(x, base) {
        const middle = base - size * 0.48;
        drawAll(top, x + (wide - total(top)) / 2, middle - size * 0.12);
        page.stroke([{ x, y: middle }, { x: x + wide, y: middle - size * 0.02 }]);
        drawAll(bottom, x + (wide - total(bottom)) / 2, middle + size * 0.8);
      } });
      rest = rest.slice(fraction[0].length);
    } else if (power) {
      const up = run(power[1], 0.52);
      out.push({ width: total(up) + gap * 0.4, draw: (x, base) => drawAll(up, x, base - size * 0.62) });
      rest = rest.slice(power[0].length);
    } else if (root) {
      const inner = run(root[1], 0.86), wide = total(inner);
      out.push({ width: wide + size * 0.5, draw(x, base) {
        page.stroke([{ x, y: base - size * 0.45 }, { x: x + size * 0.1, y: base - size * 0.5 }, { x: x + size * 0.22, y: base }, { x: x + size * 0.36, y: base - size * 1.04 }, { x: x + size * 0.42 + wide, y: base - size * 1.06 }]);
        drawAll(inner, x + size * 0.42, base);
      } });
      rest = rest.slice(root[0].length);
    } else {
      const raw = rest.startsWith("<=") ? "≤" : rest.startsWith(">=") ? "≥" : rest[0];
      rest = rest.slice(raw === "≤" || raw === "≥" ? (rest[0] === raw ? 1 : 2) : 1);
      const symbol = SYMBOLS[raw];
      if (raw === " ") out.push({ width: size * 0.34, draw() {} });
      else if (symbol) out.push({ width: symbol.width * size, draw(x, base) {
        for (const line of symbol.strokes) page.stroke(line.map(([px, py]) => ({ x: x + px * size, y: base - size + py * size })), undefined, size * 0.012);
      } });
      else {
        const g = glyphs(raw), tall = size * between(r, 0.93, 1.07) * (SMALL.includes(raw) ? 0.68 : 1), drop = (DESCENDS.includes(raw) ? 0.3 : 0) * size + between(r, -0.03, 0.03) * size;
        out.push({ width: g.width * tall / g.height + gap * between(r, 0.5, 1.5), draw: (x, base) => page.glyph(g, x, base - tall + drop, tall, slant) });
      }
    }
  }
  return out;
}

export interface Placed { x: number; y: number; width: number; height: number }
export function writeText(page: Page, glyphs: Glyphs, r: Rng, text: string, area: Box, options: Written & { size: number; at?: number; align?: "start" | "end" }): Placed {
  const slant = between(r, -0.05, 0.16);
  const tall = options.stacked && /\d\/\d/.test(text) ? 1.45 : /[()]|sqrt/.test(text) ? 1.12 : 1;
  let size = Math.min(options.size, area.height * 0.9 / tall);
  let list = pieces(page, glyphs, r, text, size, slant, options), wide = list.reduce((sum, p) => sum + p.width, 0);
  if (wide > area.width * 0.92) {
    size *= area.width * 0.92 / wide;
    list = pieces(page, glyphs, r, text, size, slant, options);
    wide = list.reduce((sum, p) => sum + p.width, 0);
  }
  const spare = area.width - wide, x0 = options.align === "end" ? area.x + spare : options.align === "start" ? area.x : area.x + spare * (options.at ?? between(r, 0.15, 0.7));
  const base = area.y + area.height / 2 + size / 2 + between(r, -0.35, 0.35) * Math.max(0, area.height - size * tall) * 0.8;
  let x = x0;
  for (const p of list) { p.draw(x, base); x += p.width; }
  return { x: x0, y: base - size, width: wide, height: size };
}

export function strikeOut(page: Page, r: Rng, at: Placed) {
  const lines = r() < 0.5 ? 1 : 2;
  for (let i = 0; i < lines; i++) {
    const y = at.y + at.height * (0.42 + 0.22 * i);
    page.stroke([{ x: at.x - 5, y: y + between(r, 2, 6) }, { x: at.x + at.width / 2, y }, { x: at.x + at.width + 4, y: y - between(r, 2, 6) }], page.pen.width * 1.1);
  }
}

export function scribble(page: Page, r: Rng, at: Placed) {
  const turns = 9 + Math.floor(r() * 5), points = Array.from({ length: turns * 2 }, (_, i) => ({
    x: at.x - 4 + (at.width + 8) * i / (turns * 2 - 1), y: i % 2 ? at.y - 3 + between(r, 0, 5) : at.y + at.height + 3 - between(r, 0, 5),
  }));
  page.stroke(points, page.pen.width * 1.3);
  page.stroke(points.map(p => ({ x: 2 * at.x + at.width - p.x, y: p.y + between(r, -4, 4) })), page.pen.width * 1.3);
}
