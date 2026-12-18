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
    // External (OpenType spec): Unicode cmap subtables use platform ID 0 (Unicode) or 3 (Windows) with encoding ID 1 (BMP) or 10 (Full Unicode).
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
