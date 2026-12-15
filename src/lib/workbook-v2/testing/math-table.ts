// Reads what the PDF check takes from the pinned STIX Two Math file: the glyph of a character (cmap), the sizes and pieces
// that Typst may draw a tall sign with (the vertical constructions of the MATH table), and the constants of its scripts. The
// check itself keeps only the result (checks/math-glyphs.ts), and a test reads it again from the file so that it cannot drift.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openTypeTable, readCff, type CffFont } from "../checks/cff";

export const PINNED_MATH_FONT = join(process.cwd(), "src/lib/workbook-v2/render/fonts/STIXTwoMath-Regular.otf");

const u16 = (d: Uint8Array, at: number) => (at + 1 < d.length ? d[at] * 256 + d[at + 1] : Number.NaN);
const i16 = (d: Uint8Array, at: number) => { const v = u16(d, at); return v >= 0x8000 ? v - 0x10000 : v; };
const u32 = (d: Uint8Array, at: number) => u16(d, at) * 65536 + u16(d, at + 2);

/** The glyph of a character, from the Unicode subtable of format 4 or 12 of a cmap. */
function glyphOfChar(cmap: Uint8Array, char: number): number | null {
  const tables = u16(cmap, 2);
  for (let i = 0; i < tables; i++) {
    const [platform, encoding, offset] = [u16(cmap, 4 + i * 8), u16(cmap, 6 + i * 8), u32(cmap, 8 + i * 8)];
    if (platform !== 3 || (encoding !== 1 && encoding !== 10)) continue;
    const format = u16(cmap, offset);
    if (format === 12) {
      const groups = u32(cmap, offset + 12);
      for (let g = 0; g < groups; g++) {
        const at = offset + 16 + g * 12;
        if (char >= u32(cmap, at) && char <= u32(cmap, at + 4)) return u32(cmap, at + 8) + char - u32(cmap, at);
      }
    } else if (format === 4 && char <= 0xffff) {
      const segments = u16(cmap, offset + 6) / 2;
      const ends = offset + 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const ranges = deltas + segments * 2;
      for (let s = 0; s < segments; s++) {
        if (char > u16(cmap, ends + s * 2) || char < u16(cmap, starts + s * 2)) continue;
        const range = u16(cmap, ranges + s * 2);
        const delta = u16(cmap, deltas + s * 2);
        if (range === 0) return (char + delta) & 0xffff;
        const glyph = u16(cmap, ranges + s * 2 + range + (char - u16(cmap, starts + s * 2)) * 2);
        return glyph === 0 ? null : (glyph + delta) & 0xffff;
      }
    }
  }
  return null;
}

/** The index of a glyph in a Coverage table, or -1. */
function coverageIndex(table: Uint8Array, at: number, glyph: number): number {
  const format = u16(table, at);
  const count = u16(table, at + 2);
  for (let i = 0; i < count; i++) {
    if (format === 1 && u16(table, at + 4 + i * 2) === glyph) return i;
    if (format === 2) {
      const r = at + 4 + i * 6;
      if (glyph >= u16(table, r) && glyph <= u16(table, r + 2)) return u16(table, r + 4) + glyph - u16(table, r);
    }
  }
  return -1;
}

export interface Construction { variants: { glyph: number; advance: number }[]; parts: { glyph: number; start: number; end: number; advance: number; extender: boolean }[] }

export interface MathFont {
  outlines: CffFont;
  glyphOfChar(char: string): number | null;
  /** The sizes of a character that Typst may draw, from the smallest, and the pieces that it builds a taller one from, from the bottom up. */
  vertical(char: string): Construction | null;
  /** Whether a glyph is in the ExtendedShapeCoverage of the MathGlyphInfo table: Typst does not take it as text-like. */
  extendedShape(glyph: number): boolean;
  /** SuperscriptBaselineDropMax and AxisHeight of the MathConstants table, in units of the font. */
  constants: { superscriptBaselineDropMax: number; axisHeight: number; minConnectorOverlap: number };
}

export function readMathFont(file = PINNED_MATH_FONT): MathFont {
  const data = new Uint8Array(readFileSync(file));
  const [cmap, math, cff] = [openTypeTable(data, "cmap"), openTypeTable(data, "MATH"), openTypeTable(data, "CFF ")];
  if (!cmap || !math || !cff) throw new Error("The pinned math font has no cmap, MATH or CFF table.");
  const constantsAt = u16(math, 4);
  const variantsAt = u16(math, 8);
  const coverageAt = variantsAt + u16(math, variantsAt + 2);
  const glyphInfoAt = u16(math, 6);
  const extendedAt = glyphInfoAt + u16(math, glyphInfoAt + 4);
  const glyphOf = (char: string) => glyphOfChar(cmap, char.codePointAt(0) ?? -1);
  return {
    outlines: readCff(cff),
    glyphOfChar: glyphOf,
    extendedShape: (glyph) => coverageIndex(math, extendedAt, glyph) >= 0,
    constants: { superscriptBaselineDropMax: i16(math, constantsAt + 48), axisHeight: i16(math, constantsAt + 12), minConnectorOverlap: u16(math, variantsAt) },
    vertical(char) {
      const glyph = glyphOf(char);
      const index = glyph === null ? -1 : coverageIndex(math, coverageAt, glyph);
      if (index < 0) return null;
      const at = variantsAt + u16(math, variantsAt + 10 + index * 2);
      const variants = Array.from({ length: u16(math, at + 2) }, (_, i) => ({ glyph: u16(math, at + 4 + i * 4), advance: u16(math, at + 6 + i * 4) }));
      const assembly = u16(math, at);
      const parts = assembly === 0 ? [] : Array.from({ length: u16(math, at + assembly + 4) }, (_, i) => {
        const p = at + assembly + 6 + i * 10;
        return { glyph: u16(math, p), start: u16(math, p + 2), end: u16(math, p + 4), advance: u16(math, p + 6), extender: (u16(math, p + 8) & 1) === 1 };
      });
      return { variants, parts };
    },
  };
}
