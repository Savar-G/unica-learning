// Reads the outlines of a CFF font program: the one that a PDF embeds for the math font (FontFile3), and the pinned STIX Two
// Math file that it is cut from. Typst embeds a subset of the font with its glyphs numbered anew (a CID-keyed CFF), so the
// PDF check reads each glyph's outline itself: its painted extent, which no table of the PDF gives (the FontBBox is one box
// for the whole font), and a print of its outline, which names the glyph of the pinned font that it is.
import { createHash } from "node:crypto";

/** What is wrong with a font program, in plain words. */
export class CffError extends Error {}
const refuse = (what = "has a font program that cannot be read"): never => { throw new CffError(what); };

/** The painted extent of a glyph in units of its em, with y up from its baseline. */
export interface GlyphBounds { xMin: number; yMin: number; xMax: number; yMax: number }

/**
 * A glyph of the font: its painted extent (null when it paints nothing) and the print of its outline. The print is the same
 * for the same outline, however the program writes it: with or without hints, widths or subroutines.
 */
export interface CffGlyph { bounds: GlyphBounds | null; print: string }

export interface CffFont {
  /** How many units make the em: 1000 for STIX Two Math. */
  unitsPerEm: number;
  /** The glyph that a PDF shows for a code of an Identity encoding (its CID), or null when the font has no such glyph. */
  glyphOfCode(code: number): CffGlyph | null;
  /** The glyph with this number in the font program. */
  glyph(gid: number): CffGlyph | null;
  /** The outline of the glyph with this number, as its program draws it. */
  segments(gid: number): Segment[] | null;
  glyphCount: number;
}

/** A point of an outline, and the parts of a path: each segment from the end of the one before it. */
type P = readonly [number, number];
export type Segment = { kind: "move"; to: P } | { kind: "line"; to: P } | { kind: "curve"; c1: P; c2: P; to: P };

/** Reads bytes with bounds checks: a short program is refused, never read past its end. */
class Bytes {
  constructor(readonly data: Uint8Array) {}
  u8(at: number): number { return at >= 0 && at < this.data.length ? this.data[at] : refuse(); }
  u16(at: number): number { return this.u8(at) * 256 + this.u8(at + 1); }
  u32(at: number): number { return this.u16(at) * 65536 + this.u16(at + 2); }
  i16(at: number): number { const v = this.u16(at); return v >= 0x8000 ? v - 0x10000 : v; }
  offset(at: number, size: number): number {
    let v = 0;
    for (let i = 0; i < size; i++) v = v * 256 + this.u8(at + i);
    return v;
  }
  slice(from: number, to: number): Uint8Array { return from >= 0 && to <= this.data.length && from <= to ? this.data.subarray(from, to) : refuse(); }
}

/** An INDEX of a CFF: its items and where it ends. */
function readIndex(b: Bytes, at: number): { items: Uint8Array[]; end: number } {
  const count = b.u16(at);
  if (count === 0) return { items: [], end: at + 2 };
  const size = b.u8(at + 2);
  if (size < 1 || size > 4) refuse();
  const offsets = Array.from({ length: count + 1 }, (_, i) => b.offset(at + 3 + i * size, size));
  const base = at + 3 + (count + 1) * size - 1;
  if (offsets[0] !== 1 || offsets.some((o, i) => i > 0 && o < offsets[i - 1])) refuse();
  return { items: offsets.slice(0, -1).map((o, i) => b.slice(base + o, base + offsets[i + 1])), end: base + offsets[count] };
}

type Dict = Map<number, number[]>;
const ESCAPED = 1200;

/** A DICT of a CFF: each operator (12 x as 1200 + x) with its operands. */
function readDict(data: Uint8Array): Dict {
  const b = new Bytes(data);
  const dict: Dict = new Map();
  let operands: number[] = [];
  for (let at = 0; at < data.length;) {
    const b0 = b.u8(at);
    if (b0 <= 21) {
      const op = b0 === 12 ? ESCAPED + b.u8(at + 1) : b0;
      at += b0 === 12 ? 2 : 1;
      dict.set(op, operands);
      operands = [];
    } else if (b0 === 28) { operands.push(b.i16(at + 1)); at += 3; }
    else if (b0 === 29) { operands.push(b.u32(at + 1) | 0); at += 5; }
    else if (b0 === 30) {
      // A real number in nibbles: digits, a point, an exponent and a minus, to the end nibble.
      let text = "";
      for (at++; ; at++) {
        const byte = b.u8(at);
        const nibbles = [byte >> 4, byte & 15];
        const done = nibbles.some((n) => n === 15);
        for (const n of nibbles) {
          if (n === 15) break;
          text += n <= 9 ? String(n) : ["." , "E", "E-", "", "-"][n - 10] ?? refuse();
        }
        if (done) { at++; break; }
      }
      const value = Number(text);
      operands.push(Number.isFinite(value) ? value : refuse());
    } else if (b0 >= 32 && b0 <= 246) { operands.push(b0 - 139); at++; }
    else if (b0 >= 247 && b0 <= 250) { operands.push((b0 - 247) * 256 + b.u8(at + 1) + 108); at += 2; }
    else if (b0 >= 251 && b0 <= 254) { operands.push(-(b0 - 251) * 256 - b.u8(at + 1) - 108); at += 2; }
    else refuse();
  }
  return dict;
}

const one = (dict: Dict, op: number): number | undefined => dict.get(op)?.[0];
const subrBias = (count: number) => (count < 1240 ? 107 : count < 33900 ? 1131 : 32768);

/** The local subroutines of a Private DICT, which starts at `at`. */
function privateSubrs(b: Bytes, dict: Dict): Uint8Array[] {
  const [size, at] = dict.get(18) ?? refuse();
  const own = readDict(b.slice(at, at + size));
  const subrs = one(own, 19);
  return subrs === undefined ? [] : readIndex(b, at + subrs).items;
}

const DEFAULT_MATRIX = [0.001, 0, 0, 0.001, 0, 0];
const multiply = (a: readonly number[], m: readonly number[]) => [a[0] * m[0] + a[1] * m[2], a[0] * m[1] + a[1] * m[3], a[2] * m[0] + a[3] * m[2], a[2] * m[1] + a[3] * m[3], a[4] * m[0] + a[5] * m[2] + m[4], a[4] * m[1] + a[5] * m[3] + m[5]];

/** The em of a font matrix that only scales, the same on both axes; any other matrix is refused. */
function unitsOf(matrix: readonly number[]): number {
  const [a, b, c, d, e, f] = matrix;
  const close = (x: number, y: number) => Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(y));
  if (!(a > 0) || !close(a, d) || !close(b, 0) || !close(c, 0) || !close(e, 0) || !close(f, 0)) refuse("has a font program that turns, tilts or moves its glyphs");
  return Math.round(1 / a);
}

/** Reads a CFF font program (a FontFile3 of a PDF, or the CFF table of an OpenType file). */
export function readCff(data: Uint8Array): CffFont {
  const b = new Bytes(data);
  if (b.u8(0) !== 1) refuse();
  const names = readIndex(b, b.u8(2));
  const tops = readIndex(b, names.end);
  const strings = readIndex(b, tops.end);
  const globals = readIndex(b, strings.end).items;
  if (names.items.length !== 1 || tops.items.length !== 1) refuse();
  const top = readDict(tops.items[0]);
  if ((one(top, ESCAPED + 6) ?? 2) !== 2) refuse();
  const charStrings = readIndex(b, one(top, 17) ?? refuse()).items;
  const count = charStrings.length;
  const topMatrix = top.get(ESCAPED + 7);
  const isCid = top.has(ESCAPED + 30);

  // The subroutines and the em of each glyph: one Private DICT for a font with names, and one per font DICT for a CID font.
  let fdOf: (gid: number) => number = () => 0;
  let fonts: { subrs: Uint8Array[]; units: number }[];
  if (isCid) {
    const fds = readIndex(b, one(top, ESCAPED + 36) ?? refuse()).items.map(readDict);
    fonts = fds.map((fd) => {
      const own = fd.get(ESCAPED + 7);
      const matrix = own ? (topMatrix ? multiply(own, topMatrix) : own) : (topMatrix ?? DEFAULT_MATRIX);
      return { subrs: privateSubrs(b, fd), units: unitsOf(matrix) };
    });
    const select = one(top, ESCAPED + 37) ?? refuse();
    const format = b.u8(select);
    if (format === 0) {
      const at = select + 1;
      fdOf = (gid) => b.u8(at + gid);
    } else if (format === 3) {
      const ranges = b.u16(select + 1);
      const list = Array.from({ length: ranges }, (_, i) => ({ first: b.u16(select + 3 + i * 3), fd: b.u8(select + 5 + i * 3) }));
      const sentinel = b.u16(select + 3 + ranges * 3);
      if (list.length === 0 || list[0].first !== 0 || sentinel !== count) refuse();
      fdOf = (gid) => { let fd = -1; for (const r of list) if (r.first <= gid) fd = r.fd; return fd; };
    } else refuse();
  } else fonts = [{ subrs: privateSubrs(b, top), units: unitsOf(topMatrix ?? DEFAULT_MATRIX) }];
  const units = fonts[0]?.units ?? refuse();
  if (fonts.some((f) => f.units !== units)) refuse("has a font program whose glyphs have ems of more than one size");

  // The CID of each glyph of a CID font, from its charset; glyph 0 is CID 0.
  const gidOfCid = new Map<number, number>();
  if (isCid) {
    const at = one(top, 15) ?? refuse();
    const format = b.u8(at);
    const cids: number[] = [0];
    let p = at + 1;
    while (cids.length < count) {
      if (format === 0) { cids.push(b.u16(p)); p += 2; }
      else if (format === 1 || format === 2) {
        const first = b.u16(p);
        const left = format === 1 ? b.u8(p + 2) : b.u16(p + 2);
        p += format === 1 ? 3 : 4;
        for (let k = 0; k <= left && cids.length < count; k++) cids.push(first + k);
      } else refuse();
    }
    cids.forEach((cid, gid) => { if (!gidOfCid.has(cid)) gidOfCid.set(cid, gid); });
  }

  const cache = new Map<number, CffGlyph>();
  const segments = (gid: number): Segment[] | null => {
    if (!Number.isInteger(gid) || gid < 0 || gid >= count) return null;
    const fd = fonts[fdOf(gid)] ?? refuse();
    return runCharString(charStrings[gid], globals, fd.subrs);
  };
  const glyph = (gid: number): CffGlyph | null => {
    const known = cache.get(gid);
    if (known) return known;
    const outline = segments(gid);
    if (!outline) return null;
    const found = glyphOf(outline);
    cache.set(gid, found);
    return found;
  };
  return {
    unitsPerEm: units,
    glyphCount: count,
    glyph,
    segments,
    // A PDF shows the glyphs of a CID font by their CIDs, and those of a font with names by their numbers.
    glyphOfCode: (code) => glyph(isCid ? gidOfCid.get(code) ?? -1 : code),
  };
}

/** The CFF table of an OpenType file with CFF outlines. */
export function openTypeTable(data: Uint8Array, tag: string): Uint8Array | null {
  const b = new Bytes(data);
  const tables = b.u16(4);
  for (let i = 0; i < tables; i++) {
    const at = 12 + i * 16;
    const name = String.fromCharCode(...b.slice(at, at + 4));
    if (name === tag) {
      const from = b.u32(at + 8);
      return b.slice(from, from + b.u32(at + 12));
    }
  }
  return null;
}

/** How deep subroutines may call each other: 10 in the Type 2 specification. */
const MAX_DEPTH = 10;
const MAX_OPERANDS = 48;

/**
 * The outline that a Type 2 charstring draws: its segments, from (0, 0). Hints, the width and subroutines are read and
 * left out. An operator that no outline of a book needs (arithmetic, an accent from two glyphs) is refused.
 */
export function runCharString(program: Uint8Array, globals: readonly Uint8Array[], locals: readonly Uint8Array[]): Segment[] {
  const segments: Segment[] = [];
  let stack: number[] = [];
  let [x, y] = [0, 0];
  let stems = 0;
  let widthRead = false;
  let ended = false;
  let open = false;
  /** The first operator that clears the stack may have the width of the glyph before its operands: one more than it takes. */
  const width = (extra: boolean) => { if (!widthRead && extra) stack.shift(); widthRead = true; };
  const moveTo = (dx: number, dy: number) => { x += dx; y += dy; segments.push({ kind: "move", to: [x, y] }); open = true; };
  const lineTo = (dx: number, dy: number) => { if (!open) refuse(); x += dx; y += dy; segments.push({ kind: "line", to: [x, y] }); };
  const curveTo = (dx1: number, dy1: number, dx2: number, dy2: number, dx3: number, dy3: number) => {
    if (!open) refuse();
    const c1: P = [x + dx1, y + dy1];
    const c2: P = [c1[0] + dx2, c1[1] + dy2];
    [x, y] = [c2[0] + dx3, c2[1] + dy3];
    segments.push({ kind: "curve", c1, c2, to: [x, y] });
  };
  const run = (code: Uint8Array, depth: number): boolean => {
    if (depth > MAX_DEPTH) refuse();
    const b = new Bytes(code);
    for (let at = 0; at < code.length;) {
      const b0 = b.u8(at);
      if (b0 >= 32 || b0 === 28) {
        if (b0 === 28) { stack.push(b.i16(at + 1)); at += 3; }
        else if (b0 <= 246) { stack.push(b0 - 139); at++; }
        else if (b0 <= 250) { stack.push((b0 - 247) * 256 + b.u8(at + 1) + 108); at += 2; }
        else if (b0 <= 254) { stack.push(-(b0 - 251) * 256 - b.u8(at + 1) - 108); at += 2; }
        else { stack.push((b.u32(at + 1) | 0) / 65536); at += 5; }
        if (stack.length > MAX_OPERANDS) refuse();
        continue;
      }
      at++;
      const s = stack;
      switch (b0) {
        case 1: case 3: case 18: case 23: width(s.length % 2 === 1); stems += s.length >> 1; stack = []; break;
        case 19: case 20: {
          // A mask after stems with no operator of their own: the operands are vertical stems.
          if (s.length > 0) { width(s.length % 2 === 1); stems += stack.length >> 1; }
          widthRead = true;
          at += (stems + 7) >> 3;
          stack = [];
          break;
        }
        case 21: width(stack.length === 3); if (stack.length !== 2) refuse(); moveTo(stack[0], stack[1]); stack = []; break;
        case 22: width(stack.length === 2); if (stack.length !== 1) refuse(); moveTo(stack[0], 0); stack = []; break;
        case 4: width(stack.length === 2); if (stack.length !== 1) refuse(); moveTo(0, stack[0]); stack = []; break;
        case 5: if (s.length % 2 !== 0 || s.length === 0) refuse(); for (let i = 0; i < s.length; i += 2) lineTo(s[i], s[i + 1]); stack = []; break;
        case 6: case 7: {
          if (s.length === 0) refuse();
          s.forEach((d, i) => ((i % 2 === 0) === (b0 === 6) ? lineTo(d, 0) : lineTo(0, d)));
          stack = [];
          break;
        }
        case 8: if (s.length % 6 !== 0 || s.length === 0) refuse(); for (let i = 0; i < s.length; i += 6) curveTo(s[i], s[i + 1], s[i + 2], s[i + 3], s[i + 4], s[i + 5]); stack = []; break;
        case 24: {
          if (s.length < 8 || (s.length - 2) % 6 !== 0) refuse();
          let i = 0;
          for (; i + 6 <= s.length - 2; i += 6) curveTo(s[i], s[i + 1], s[i + 2], s[i + 3], s[i + 4], s[i + 5]);
          lineTo(s[i], s[i + 1]);
          stack = [];
          break;
        }
        case 25: {
          if (s.length < 8 || (s.length - 6) % 2 !== 0) refuse();
          let i = 0;
          for (; i < s.length - 6; i += 2) lineTo(s[i], s[i + 1]);
          curveTo(s[i], s[i + 1], s[i + 2], s[i + 3], s[i + 4], s[i + 5]);
          stack = [];
          break;
        }
        case 26: case 27: {
          // vvcurveto and hhcurveto: an odd first operand moves the first curve across.
          let i = 0;
          let first = 0;
          if (s.length % 4 === 1) { first = s[0]; i = 1; }
          if ((s.length - i) % 4 !== 0 || s.length - i === 0) refuse();
          for (; i < s.length; i += 4) {
            if (b0 === 26) curveTo(first, s[i], s[i + 1], s[i + 2], 0, s[i + 3]);
            else curveTo(s[i], first, s[i + 1], s[i + 2], s[i + 3], 0);
            first = 0;
          }
          stack = [];
          break;
        }
        case 30: case 31: {
          // vhcurveto and hvcurveto: curves that start upright and flat by turns; a last odd operand ends the last curve across.
          const n = s.length;
          if (n < 4 || !(n % 8 === 0 || n % 8 === 1 || n % 8 === 4 || n % 8 === 5)) refuse();
          let vertical = b0 === 30;
          for (let i = 0; i + 4 <= n; i += 4) {
            const last = i + 4 === n - 1 ? s[n - 1] : 0;
            if (vertical) curveTo(0, s[i], s[i + 1], s[i + 2], s[i + 3], last);
            else curveTo(s[i], 0, s[i + 1], s[i + 2], last, s[i + 3]);
            vertical = !vertical;
          }
          stack = [];
          break;
        }
        case 10: case 29: {
          const subrs = b0 === 10 ? locals : globals;
          const index = (stack.pop() ?? refuse()) + subrBias(subrs.length);
          if (run(subrs[index] ?? refuse(), depth + 1)) return true;
          break;
        }
        case 11: return false;
        case 14: {
          // An endchar with four operands draws an accented glyph from two others (seac), which no notation needs.
          if (stack.length === 1 || stack.length === 5) { if (!widthRead) stack.shift(); }
          if (stack.length !== 0) refuse();
          ended = true;
          return true;
        }
        case 12: {
          const op = b.u8(at);
          at++;
          const f = s;
          if (op === 35 && f.length === 13) { curveTo(f[0], f[1], f[2], f[3], f[4], f[5]); curveTo(f[6], f[7], f[8], f[9], f[10], f[11]); }
          else if (op === 34 && f.length === 7) { const y0 = y; curveTo(f[0], 0, f[1], f[2], f[3], 0); curveTo(f[4], 0, f[5], y0 - y, f[6], 0); }
          else if (op === 36 && f.length === 9) { const y0 = y; curveTo(f[0], f[1], f[2], f[3], f[4], 0); curveTo(f[5], 0, f[6], f[7], f[8], y0 - (y + f[7])); }
          else if (op === 37 && f.length === 11) {
            const [x0, y0] = [x, y];
            const dx = f[0] + f[2] + f[4] + f[6] + f[8];
            const dy = f[1] + f[3] + f[5] + f[7] + f[9];
            curveTo(f[0], f[1], f[2], f[3], f[4], f[5]);
            const [ex, ey] = Math.abs(dx) > Math.abs(dy) ? [f[10], y0 - (y + f[7] + f[9])] : [x0 - (x + f[6] + f[8]), f[10]];
            curveTo(f[6], f[7], f[8], f[9], ex, ey);
          } else refuse("has a glyph with an operator that no outline of a book has");
          stack = [];
          break;
        }
        default: refuse("has a glyph with an operator that no outline of a book has");
      }
    }
    return false;
  };
  run(program, 0);
  if (!ended) refuse();
  return segments;
}

/** The values of t in (0, 1) where one coordinate of a cubic Bézier curve turns: where its derivative is zero. */
function turns(p0: number, p1: number, p2: number, p3: number): number[] {
  // The derivative is 3 (a t² + b t + c).
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const roots = Math.abs(a) < 1e-12 ? (Math.abs(b) < 1e-12 ? [] : [-c / b]) : (() => {
    const d = b * b - 4 * a * c;
    if (d < 0) return [];
    const r = Math.sqrt(d);
    return [(-b + r) / (2 * a), (-b - r) / (2 * a)];
  })();
  return roots.filter((t) => t > 0 && t < 1);
}
const at = (p0: number, p1: number, p2: number, p3: number, t: number) => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};

/**
 * The painted extent of an outline: the ends of its segments and the turning points of its curves. A move that no segment
 * follows paints nothing. Control points off the curve are not ink, so they are not in it.
 */
export function boundsOf(segments: readonly Segment[]): GlyphBounds | null {
  let box: GlyphBounds | null = null;
  const add = (px: number, py: number) => {
    box = box ? { xMin: Math.min(box.xMin, px), yMin: Math.min(box.yMin, py), xMax: Math.max(box.xMax, px), yMax: Math.max(box.yMax, py) } : { xMin: px, yMin: py, xMax: px, yMax: py };
  };
  let from: P = [0, 0];
  for (const s of segments) {
    if (s.kind !== "move") {
      add(...from);
      add(...s.to);
      if (s.kind === "curve") {
        for (const t of turns(from[0], s.c1[0], s.c2[0], s.to[0])) add(at(from[0], s.c1[0], s.c2[0], s.to[0], t), at(from[1], s.c1[1], s.c2[1], s.to[1], t));
        for (const t of turns(from[1], s.c1[1], s.c2[1], s.to[1])) add(at(from[0], s.c1[0], s.c2[0], s.to[0], t), at(from[1], s.c1[1], s.c2[1], s.to[1], t));
      }
    }
    from = s.to;
  }
  return box;
}

const show = (n: number) => String(Math.round(n * 1000) / 1000);

/**
 * The print of an outline: a hash of its segments, in its own units, with each move that a segment follows. Two programs
 * that draw one outline give one print, and another outline gives another.
 */
export function printOf(segments: readonly Segment[]): string {
  const parts: string[] = [];
  let pending: P | null = null;
  for (const s of segments) {
    if (s.kind === "move") { pending = s.to; continue; }
    if (pending) { parts.push(`M${show(pending[0])},${show(pending[1])}`); pending = null; }
    parts.push(s.kind === "line" ? `L${show(s.to[0])},${show(s.to[1])}` : `C${[...s.c1, ...s.c2, ...s.to].map(show).join(",")}`);
  }
  return createHash("sha256").update(parts.join(" ")).digest("hex").slice(0, 16);
}

const glyphOf = (segments: readonly Segment[]): CffGlyph => ({ bounds: boundsOf(segments), print: printOf(segments) });
