import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isPrintable } from "../contract";
import { PINS } from "../render/pins";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { ADVANCE_TABLES, GEIST_REGULAR_ADVANCES, GLYPH_OVERHANGS, geistRegularWidth, roleOverhang, roleTextWidth } from "./text-width";

const FONTS = join(__dirname, "../render/fonts");

/** The box of the outline of a letter, from the start of its advance box, in font units. */
interface Bounds { xMin: number; xMax: number }

/**
 * The advance of each letter in a TrueType font, from its cmap (format 4 or 12) and hmtx tables, and the box of its outline
 * from its loca and glyf tables (null for a letter with no outline, such as a space), in font units.
 */
function advances(file: string): { unitsPerEm: number; advance: (letter: string) => number | null; bounds: (letter: string) => Bounds | null } {
  const bytes = readFileSync(file);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables: Record<string, number> = {};
  for (let i = 0; i < view.getUint16(4); i++) tables[bytes.toString("latin1", 12 + i * 16, 16 + i * 16)] = view.getUint32(12 + i * 16 + 8);
  const metrics = view.getUint16(tables.hhea + 34);
  let format4: number | null = null, format12: number | null = null;
  for (let i = 0; i < view.getUint16(tables.cmap + 2); i++) {
    const platform = view.getUint16(tables.cmap + 4 + i * 8), at = tables.cmap + view.getUint32(tables.cmap + 8 + i * 8);
    if (view.getUint16(at) === 4 && platform === 3) format4 = at;
    if (view.getUint16(at) === 12) format12 = at;
  }
  const glyph = (code: number): number => {
    if (format12 !== null) {
      for (let i = 0; i < view.getUint32(format12 + 12); i++) {
        const at = format12 + 16 + i * 12;
        if (code >= view.getUint32(at) && code <= view.getUint32(at + 4)) return view.getUint32(at + 8) + code - view.getUint32(at);
      }
      return 0;
    }
    if (format4 === null) throw new Error("the font has no Unicode cmap");
    const segments = view.getUint16(format4 + 6) / 2, ends = format4 + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, ranges = deltas + segments * 2;
    for (let i = 0; i < segments; i++) {
      if (code > view.getUint16(ends + i * 2)) continue;
      const start = view.getUint16(starts + i * 2), delta = view.getInt16(deltas + i * 2), range = view.getUint16(ranges + i * 2);
      if (code < start) return 0;
      if (range === 0) return (code + delta) & 0xffff;
      const found = view.getUint16(ranges + i * 2 + range + (code - start) * 2);
      return found === 0 ? 0 : (found + delta) & 0xffff;
    }
    return 0;
  };
  const longOffsets = view.getInt16(tables.head + 50) === 1;
  const offset = (id: number) => (longOffsets ? view.getUint32(tables.loca + id * 4) : view.getUint16(tables.loca + id * 2) * 2);
  return {
    unitsPerEm: view.getUint16(tables.head + 18),
    advance: (letter) => {
      const id = glyph(letter.codePointAt(0)!);
      return id === 0 ? null : view.getUint16(tables.hmtx + Math.min(id, metrics - 1) * 4);
    },
    bounds: (letter) => {
      const id = glyph(letter.codePointAt(0)!);
      if (id === 0 || offset(id) === offset(id + 1)) return null;
      const at = tables.glyf + offset(id);
      return { xMin: view.getInt16(at + 2), xMax: view.getInt16(at + 6) };
    },
  };
}

/** Every character that the fonts can print (contract.ts, `isPrintable`), of the Basic Multilingual Plane. */
const PRINTABLE_LETTERS = Array.from({ length: 0x10000 - 32 }, (_, i) => String.fromCharCode(i + 32)).filter(isPrintable);

describe("the width of a line of Geist", () => {
  it.each(Object.keys(ADVANCE_TABLES))("has the advance of each letter as the bundled %s has it", (file) => {
    const bundled = advances(join(__dirname, "../render/fonts", file));
    expect(bundled.unitsPerEm).toBe(1000);
    expect(Object.keys(ADVANCE_TABLES[file])).toEqual(Object.keys(GEIST_REGULAR_ADVANCES));
    for (const [letter, advance] of Object.entries(ADVANCE_TABLES[file])) expect([letter, bundled.advance(letter)]).toEqual([letter, advance]);
  });

  it("measures a role in a font of a table with its tracking, and a role in another font as too wide", () => {
    const unit = TYPE_ROLES[PRINTED_ROLES.unit];
    expect(unit.font).toBe("Geist-Medium");
    expect(roleTextWidth("mm", PRINTED_ROLES.unit)).toBeCloseTo(((2 * ADVANCE_TABLES["Geist-Medium.ttf"].m) / 1000) * unit.size * 1.02, 6);
    // The title of a topic is in Geist SemiBold, which has a table.
    const heading = TYPE_ROLES[PRINTED_ROLES.heading];
    expect(heading.font).toBe("Geist-SemiBold");
    const semibold = ADVANCE_TABLES["Geist-SemiBold.ttf"];
    expect(roleTextWidth("Ab", PRINTED_ROLES.heading)).toBeCloseTo(((semibold.A + semibold.b) / 1000) * heading.size * 1.02, 6);
    // Geist Light is pinned for the cover only: the book's text has no table for it.
    expect(TYPE_ROLES["cover-topic"].font).toBe("Geist-Light");
    expect(roleTextWidth("Ab", "cover-topic")).toBe(Infinity);
  });

  it("holds every printable ASCII letter, and counts a letter it does not hold as one em", () => {
    for (let code = 32; code < 127; code++) expect(GEIST_REGULAR_ADVANCES[String.fromCharCode(code)]).toBeGreaterThan(0);
    expect(geistRegularWidth("∑", 10)).toBeCloseTo(10 * 1.02, 6);
  });

  it("is a little more than Typst draws a step line (179.5 points at 10.5)", () => {
    // checks/fit.ts measured this line at 179.5 points when it did not fit beside two wide stacks.
    const width = geistRegularWidth("9 × 9 = 81, plus 8 is 89, write 9, carry 8", 10.5);
    expect(width).toBeGreaterThanOrEqual(179.5);
    expect(width).toBeLessThan(179.5 * 1.04);
  });
});

describe("how far a letter prints outside its advance box", () => {
  // The text fonts a book is drawn with. Geist-Light.ttf sits in the same folder for the cover, which this table does not lay out.
  const bundled = Object.keys(PINS.fonts).filter((file) => file.endsWith(".ttf")).sort();

  it("is known for each bundled text font", () => {
    expect(Object.keys(GLYPH_OVERHANGS).sort()).toEqual(bundled);
    expect(readdirSync(FONTS).filter((file) => file.endsWith(".ttf")).sort()).toEqual([...bundled, "Geist-Light.ttf"].sort());
  });

  it.each(bundled)("is the farthest that a printable letter of the bundled %s reaches, to the left or to the right", (file) => {
    const font = advances(join(FONTS, file));
    expect(font.unitsPerEm).toBe(1000);
    let farthest = 0;
    for (const letter of PRINTABLE_LETTERS) {
      const advance = font.advance(letter);
      expect([letter, advance]).not.toEqual([letter, null]);
      const box = font.bounds(letter);
      if (box && advance !== null) farthest = Math.max(farthest, -box.xMin, box.xMax - advance);
    }
    expect(GLYPH_OVERHANGS[file]).toBe(farthest);
  });

  it("holds the left bearing of a \"j\" that starts a line of a word problem", () => {
    expect(advances(join(FONTS, "Geist-Regular.ttf")).bounds("j")?.xMin).toBe(-5);
    const story = TYPE_ROLES[PRINTED_ROLES.story];
    expect(story.font).toBe("Geist-Regular");
    expect(roleOverhang(PRINTED_ROLES.story)).toBeCloseTo((GLYPH_OVERHANGS["Geist-Regular.ttf"] / 1000) * story.size, 9);
    expect(roleOverhang(PRINTED_ROLES.story)).toBeGreaterThanOrEqual((5 / 1000) * story.size);
    // Geist Light has no entry, so a role in it counts as the widest.
    expect(roleOverhang("cover-topic")).toBeCloseTo((Math.max(...Object.values(GLYPH_OVERHANGS)) / 1000) * TYPE_ROLES["cover-topic"].size, 9);
  });
});
