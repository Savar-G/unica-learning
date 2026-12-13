import { describe, expect, it } from "vitest";
import { boundsOf, CffError, printOf, readCff, runCharString, type Segment } from "./cff";
import { isAssembly, SUPERSCRIPT_DROP_MAX, TALL_SIGNS } from "./math-glyphs";
import bounds from "../fixtures/stix-glyph-bounds.json";
import { charStringOf, cidFontProgram } from "../testing/fake-cff";
import { readMathFont } from "../testing/math-table";

const MATH = readMathFont();
const { outlines } = MATH;
const glyphOf = (char: string) => MATH.glyphOfChar(char) ?? Number.NaN;

describe("the outlines of the pinned math font", () => {
  it("reads every glyph of the font, each with one em of 1000 units", () => {
    expect(outlines.unitsPerEm).toBe(1000);
    expect(outlines.glyphCount).toBe(6760);
    for (let gid = 0; gid < outlines.glyphCount; gid++) expect(outlines.glyph(gid)?.print).toMatch(/^[0-9a-f]{16}$/);
  });

  // The fixture is what fontTools reads for the glyphs that notation draws, each size and part of a tall sign, and each
  // glyph whose curves turn between their control points, so that their control points are outside their ink.
  it("finds the painted extent of each glyph that notation draws, as fontTools does, also where a curve turns between its control points", () => {
    const wanted = Object.entries(bounds.bounds);
    expect(wanted.length).toBeGreaterThan(300);
    for (const [gid, [xMin, yMin, xMax, yMax]] of wanted) {
      const found = outlines.glyph(Number(gid))?.bounds;
      expect(found, `glyph ${gid}`).toBeTruthy();
      for (const [a, b] of [[found?.xMin, xMin], [found?.yMin, yMin], [found?.xMax, xMax], [found?.yMax, yMax]]) expect(Math.abs((a ?? Number.NaN) - (b ?? Number.NaN)), `glyph ${gid}`).toBeLessThan(1e-4);
    }
  });

  it("gives each glyph its own extent, not the box of the whole font", () => {
    // The font goes from -1.641 to 2.627 em (its head table); a 7 from -0.008 to 0.63, a y from -0.235 to 0.473, and a −
    // from 0.225 to 0.293 above the baseline.
    expect(outlines.glyph(glyphOf("7"))?.bounds).toEqual({ xMin: 42, yMin: -8, xMax: 464, yMax: 630 });
    expect(outlines.glyph(glyphOf("y"))?.bounds).toEqual({ xMin: -12, yMin: -235, xMax: 493, yMax: 473 });
    expect(outlines.glyph(glyphOf("−"))?.bounds).toEqual({ xMin: 62, yMin: 225, xMax: 658, yMax: 293 });
  });

  it("gives another print to each glyph of a tall sign, and the same print to the same outline", () => {
    const prints = new Set([..."|()√"].flatMap((sign) => { const v = MATH.vertical(sign); return [...(v?.variants ?? []), ...(v?.parts ?? [])].map((g) => g.glyph); })).values();
    const byGlyph = [...prints].map((gid) => outlines.glyph(gid)?.print);
    expect(new Set(byGlyph).size).toBe(byGlyph.length);
    // The bar is one glyph that Typst repeats.
    expect(MATH.vertical("|")?.parts.map((p) => p.glyph)).toEqual([glyphOf("|"), glyphOf("|")]);
  });
});

describe("the tall signs that the check knows", () => {
  it("are the sizes and parts of the MATH table of the pinned font, by the prints of their outlines", () => {
    for (const sign of ["|", "(", ")", "√"] as const) {
      const v = MATH.vertical(sign);
      expect({ variants: v?.variants.map((g) => outlines.glyph(g.glyph)?.print), parts: v?.parts.map((p) => ({ print: outlines.glyph(p.glyph)?.print, extender: p.extender })) }).toEqual(TALL_SIGNS[sign]);
    }
    // Typst never makes the overlap of two pieces smaller than this, so pieces always overlap.
    expect(MATH.constants.minConnectorOverlap).toBe(100);
    expect(MATH.constants.superscriptBaselineDropMax / outlines.unitsPerEm).toBe(SUPERSCRIPT_DROP_MAX);
  });

  // Typst takes a glyph of the ExtendedShapeCoverage, or a sign of pieces, as not text-like (notation-marks.ts).
  it("are extended shapes of the MATH table in each of their sizes, and in none of their parts but the bar", () => {
    for (const sign of ["|", "(", ")", "√"] as const) {
      const v = MATH.vertical(sign);
      expect(v?.variants.map((g) => MATH.extendedShape(g.glyph)), sign).toEqual(v?.variants.map(() => true));
      expect(v?.parts.map((p) => MATH.extendedShape(p.glyph)), sign).toEqual(v?.parts.map(() => sign === "|"));
    }
    expect(MATH.extendedShape(glyphOf("7"))).toBe(false);
  });

  it("takes a sign of one of its sizes, or of its parts with every extender repeated alike, and nothing else", () => {
    const [bottom, middle, top] = TALL_SIGNS["("].parts.map((p) => p.print);
    const [rightBottom, , rightTop] = TALL_SIGNS[")"].parts.map((p) => p.print);
    expect(isAssembly(TALL_SIGNS["("], [TALL_SIGNS["("].variants[5]])).toBe(true);
    expect(isAssembly(TALL_SIGNS["("], [bottom, top])).toBe(true);
    expect(isAssembly(TALL_SIGNS["("], [bottom, middle, middle, middle, top])).toBe(true);
    // A piece missing at an end, a piece of the other bracket, the pieces upside down, or a size among the parts.
    expect(isAssembly(TALL_SIGNS["("], [bottom, middle, middle])).toBe(false);
    expect(isAssembly(TALL_SIGNS["("], [middle, middle, top])).toBe(false);
    expect(isAssembly(TALL_SIGNS["("], [bottom, middle, rightTop])).toBe(false);
    expect(isAssembly(TALL_SIGNS["("], [rightBottom, middle, top])).toBe(false);
    expect(isAssembly(TALL_SIGNS["("], [top, middle, bottom])).toBe(false);
    expect(isAssembly(TALL_SIGNS["("], [bottom, TALL_SIGNS["("].variants[0], top])).toBe(false);
    // A tall bar is the bar, as many times as Typst needs.
    const bar = TALL_SIGNS["|"].variants[0];
    for (let n = 1; n <= 7; n++) expect(isAssembly(TALL_SIGNS["|"], Array<string>(n).fill(bar))).toBe(true);
    expect(isAssembly(TALL_SIGNS["|"], [bar, TALL_SIGNS["("].variants[0]])).toBe(false);
    // A root sign has its foot, its upright repeated and its top.
    const [foot, upright, head] = TALL_SIGNS["√"].parts.map((p) => p.print);
    expect(isAssembly(TALL_SIGNS["√"], [foot, upright, upright, head])).toBe(true);
    expect(isAssembly(TALL_SIGNS["√"], [foot, upright, upright])).toBe(false);
  });
});

describe("a font program as Typst embeds it", () => {
  // Typst embeds a subset of the font with its glyphs numbered anew, each with a CID, in a CID-keyed CFF with no
  // subroutines. Glyphs of the pinned font written so, under CIDs of another order, read back the same.
  const chosen = ["7", "y", "−", "∫", "|", "(", ")", "√"].map(glyphOf);
  const parts = [..."()√"].flatMap((sign) => MATH.vertical(sign)?.parts.map((p) => p.glyph) ?? []);
  const gids = [...chosen, ...parts, ...(MATH.vertical("(")?.variants.map((v) => v.glyph) ?? [])];
  const cids = new Map(gids.map((gid, i) => [900 - 7 * i, gid]));
  const program = readCff(cidFontProgram(new Map([...cids].map(([cid, gid]) => [cid, outlines.segments(gid) ?? []]))));

  it("reads each glyph by its CID with the painted extent and the print of the glyph of the pinned font", () => {
    expect(program.glyphCount).toBe(cids.size + 1);
    for (const [cid, gid] of cids) expect(program.glyphOfCode(cid)).toEqual(outlines.glyph(gid));
    // A CID that the subset does not have shows no glyph.
    expect(program.glyphOfCode(901)).toBeNull();
    expect(program.glyphOfCode(5)).toBeNull();
  });

  it("gives one print and one extent to an outline however its program writes it: with a width, hints, a mask and subroutines", () => {
    const outline = outlines.segments(glyphOf("7")) ?? [];
    const plain = Uint8Array.from(charStringOf(outline));
    // The same outline with a width, two horizontal stems, a hint mask, and its drawing in a global subroutine.
    const body = Array.from(plain.subarray(0, plain.length - 1));
    const subr = Uint8Array.from([...body, 11]);
    const hinted = Uint8Array.from([139 + 50, 139, 139 + 20, 139 + 100, 139 + 20, 18, 19, 0xc0, 139 - 107, 29, 14]);
    const segments = runCharString(hinted, [subr], []);
    expect(printOf(segments)).toBe(printOf(outline));
    expect(boundsOf(segments)).toEqual(boundsOf(outline));
    // hlineto and vlineto draw the same as rlineto.
    const box = (ops: number[]) => printOf(runCharString(Uint8Array.from([...ops, 14]), [], []));
    expect(box([139, 139, 21, 139 + 50, 139 + 60, 139 - 50, 6])).toBe(box([139, 139, 21, 139 + 50, 139, 5, 139, 139 + 60, 5, 139 - 50, 139, 5]));
  });

  it("refuses a program that it cannot read: an accent built from two glyphs, an operator of no outline, a cut charstring, a call past its subroutines or into itself", () => {
    const refused = (ops: number[], globals: Uint8Array[] = []) => expect(() => runCharString(Uint8Array.from(ops), globals, [])).toThrow(CffError);
    refused([139, 139, 139 + 50, 139 + 60, 14]);
    refused([139, 139, 21, 12, 23, 14]);
    refused([139, 139, 21, 139 + 10, 139 + 10, 5]);
    refused([139, 29, 14]);
    refused([139, 139, 21, 32, 29, 14], [Uint8Array.from([32, 29, 11])]);
    // A line before any move.
    refused([139 + 10, 139 + 10, 5, 14]);
    expect(() => readCff(Uint8Array.from([1, 0, 4, 4, 0]))).toThrow(CffError);
  });

  it("finds the ink of a curve at its turn, not at its control points, and paints nothing for a move alone", () => {
    const curve: Segment[] = [{ kind: "move", to: [0, 0] }, { kind: "curve", c1: [0, 100], c2: [100, 100], to: [100, 0] }];
    expect(boundsOf(curve)).toEqual({ xMin: 0, yMin: 0, xMax: 100, yMax: 75 });
    expect(boundsOf([{ kind: "move", to: [10, 10] }])).toBeNull();
  });
});
