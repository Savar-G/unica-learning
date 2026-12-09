// The letters a font file can print: the code points its Unicode character maps (the cmap table, formats 4 and 12) send to
// a glyph other than the empty glyph 0. The cover checks each of its texts against the font of its role with these, so a
// letter that the pinned font lacks is refused in plain words instead of printing as nothing. Pure.

/** The code points with a glyph in a TrueType or OpenType font, read from its Unicode cmap subtables. */
export function fontLetters(bytes: Uint8Array): Set<number> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  let cmap = -1;
  for (let i = 0; i < view.getUint16(4); i++) if (tag(12 + 16 * i) === "cmap") cmap = view.getUint32(12 + 16 * i + 8);
  if (cmap < 0) throw new Error("The font has no character map.");
  const letters = new Set<number>();
  for (let i = 0; i < view.getUint16(cmap + 2); i++) {
    const platform = view.getUint16(cmap + 4 + 8 * i);
    const encoding = view.getUint16(cmap + 4 + 8 * i + 2);
    // Unicode subtables only: platform 0, or Windows (3) with Unicode BMP (1) or full Unicode (10).
    if (!(platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10)))) continue;
    const sub = cmap + view.getUint32(cmap + 4 + 8 * i + 4);
    const format = view.getUint16(sub);
    if (format === 4) {
      const segments = view.getUint16(sub + 6) / 2;
      for (let s = 0; s < segments; s++) {
        const end = view.getUint16(sub + 14 + 2 * s);
        const start = view.getUint16(sub + 16 + 2 * segments + 2 * s);
        const delta = view.getInt16(sub + 16 + 4 * segments + 2 * s);
        const rangeAt = sub + 16 + 6 * segments + 2 * s;
        const range = view.getUint16(rangeAt);
        for (let code = start; code <= end && code !== 0xffff; code++) {
          let glyph: number;
          if (range === 0) glyph = (code + delta) & 0xffff;
          else {
            const raw = view.getUint16(rangeAt + range + 2 * (code - start));
            glyph = raw === 0 ? 0 : (raw + delta) & 0xffff;
          }
          if (glyph !== 0) letters.add(code);
        }
      }
    } else if (format === 12) {
      const groups = view.getUint32(sub + 12);
      for (let g = 0; g < groups; g++) {
        const at = sub + 16 + 12 * g;
        const [start, end, first] = [view.getUint32(at), view.getUint32(at + 4), view.getUint32(at + 8)];
        for (let code = start; code <= end; code++) if (first + (code - start) !== 0) letters.add(code);
      }
    }
  }
  return letters;
}
