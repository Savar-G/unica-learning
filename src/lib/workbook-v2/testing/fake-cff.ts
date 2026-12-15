// Writes a CID-keyed CFF font program, as Typst embeds a subset of the math font: its glyphs numbered anew, each with a CID,
// in one font DICT, with outlines and no hints or subroutines. For the fake PDF of tests that need no Typst, and for the tests
// of the reader of outlines. Synthetic glyphs, or outlines read from the pinned font.
import type { Segment } from "../checks/cff";

/**
 * The outline of a synthetic glyph of the fake math font: a block 0.5 of the em wide and 0.2 high, on the baseline. It is
 * so low that it fits in each box where a test of the fake typesetter draws a character of notation.
 */
export const BLOCK: readonly Segment[] = [
  { kind: "move", to: [0, 0] },
  { kind: "line", to: [500, 0] },
  { kind: "line", to: [500, 200] },
  { kind: "line", to: [0, 200] },
];

/** A number of a charstring or a DICT: an integer in the short forms, any other as a 16.16 fixed number of a charstring. */
function number(v: number, dict = false): number[] {
  if (Number.isInteger(v) && v >= -107 && v <= 107) return [v + 139];
  if (Number.isInteger(v) && v >= 108 && v <= 1131) return [((v - 108) >> 8) + 247, (v - 108) & 255];
  if (Number.isInteger(v) && v >= -1131 && v <= -108) return [((-v - 108) >> 8) + 251, (-v - 108) & 255];
  if (Number.isInteger(v) && v >= -32768 && v <= 32767) return [28, (v >> 8) & 255, v & 255];
  if (dict) throw new Error(`No DICT number for ${v}.`);
  const fixed = Math.round(v * 65536) | 0;
  return [255, (fixed >>> 24) & 255, (fixed >>> 16) & 255, (fixed >>> 8) & 255, fixed & 255];
}

/** A Type 2 charstring that draws the outline: moves, lines and curves from point to point, and its end. */
export function charStringOf(outline: readonly Segment[]): number[] {
  const out: number[] = [];
  let [x, y] = [0, 0];
  const to = ([px, py]: readonly [number, number]) => { const d = [px - x, py - y]; [x, y] = [px, py]; return d; };
  for (const s of outline) {
    if (s.kind === "move") out.push(...to(s.to).flatMap((v) => number(v)), 21);
    else if (s.kind === "line") out.push(...to(s.to).flatMap((v) => number(v)), 5);
    else out.push(...[...to(s.c1), ...to(s.c2), ...to(s.to)].flatMap((v) => number(v)), 8);
  }
  return [...out, 14];
}

/** An INDEX of a CFF, with offsets of four bytes. */
function index(items: readonly number[][]): number[] {
  if (items.length === 0) return [0, 0];
  const offsets = [1];
  for (const item of items) offsets.push(offsets[offsets.length - 1] + item.length);
  return [items.length >> 8, items.length & 255, 4, ...offsets.flatMap((o) => [(o >>> 24) & 255, (o >>> 16) & 255, (o >>> 8) & 255, o & 255]), ...items.flat()];
}
/** An offset of a DICT, always five bytes, so that the places of the parts are known before they are written. */
const offset = (v: number) => [29, (v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

/** A CID-keyed CFF whose glyph 1, 2, … has the first, second, … CID of `glyphs` and its outline. Glyph 0 is empty. */
export function cidFontProgram(glyphs: ReadonlyMap<number, readonly Segment[]>): Uint8Array {
  const cids = [...glyphs.keys()];
  const charStrings = index([[14], ...cids.map((cid) => charStringOf(glyphs.get(cid) ?? []))]);
  const charset = [0, ...cids.flatMap((cid) => [cid >> 8, cid & 255])];
  const fdSelect = [0, ...Array<number>(cids.length + 1).fill(0)];
  const privateDict = [139, 20];
  const header = [1, 0, 4, 4];
  const names = index([[..."FakeMath"].map((c) => c.charCodeAt(0))]);
  const strings = index(["Adobe", "Identity"].map((t) => [...t].map((c) => c.charCodeAt(0))));
  const globals = index([]);
  // The top DICT has a fixed size, so its offsets can be found before it is written.
  const topOf = (at: { charset: number; charStrings: number; fdArray: number; fdSelect: number }) => [
    ...number(391, true), ...number(392, true), ...number(0, true), 12, 30,
    ...number(cids.length + 1, true), 12, 34,
    ...offset(at.charset), 15, ...offset(at.charStrings), 17, ...offset(at.fdArray), 12, 36, ...offset(at.fdSelect), 12, 37,
  ];
  const topSize = index([topOf({ charset: 0, charStrings: 0, fdArray: 0, fdSelect: 0 })]).length;
  const start = header.length + names.length + topSize + strings.length + globals.length;
  const at = { charset: start, fdSelect: start + charset.length, charStrings: start + charset.length + fdSelect.length, fdArray: 0 };
  at.fdArray = at.charStrings + charStrings.length;
  const fdArraySize = index([[...offset(0), ...offset(0), 18]]).length;
  const privateAt = at.fdArray + fdArraySize;
  const fdArray = index([[...offset(privateDict.length), ...offset(privateAt), 18]]);
  return Uint8Array.from([...header, ...names, ...index([topOf(at)]), ...strings, ...globals, ...charset, ...fdSelect, ...charStrings, ...fdArray, ...privateDict]);
}
