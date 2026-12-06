import { faceTokenText, type Face, type Notation, type Rect } from "../contract";
import type { TokenPlace } from "./templates";

const GUTTER = 8;
const COMPACT_PROMPT_CHARACTERS = 16;

/** Width bounds from the pinned 16-point STIX Two Math rendering. */
function notationWidth(notation: Notation): number {
  switch (notation.kind) {
    case "num": return 8 * notation.text.length;
    case "sign": return 19;
    case "frac": {
      const num = notationWidth(notation.num), den = notationWidth(notation.den);
      return notation.form === "stacked" ? Math.max(num, den) + 3.2 : num + den + 8;
    }
    case "mixed": return notationWidth(notation.whole) + Math.max(notationWidth(notation.num), notationWidth(notation.den)) + 3.2;
    case "row": return notation.items.reduce((width, item) => width + notationWidth(item), 0);
    case "group": return notationWidth(notation.body) + 26;
    default: return Infinity;
  }
}

/** Compact cells have room for stacked fractions. Longer calculations need their own row. */
function needsFullRow(face: Face | undefined, promptWidth: number): boolean {
  if (face?.kind !== "equation") return false;
  return face.tokens.some(token => {
    if ("blank" in token) return false;
    if (faceTokenText(token).length > COMPACT_PROMPT_CHARACTERS) return true;
    if ("notation" in token) return notationWidth(token.notation) > promptWidth;
    // Upper bounds for the Geist advances of digits, operators and separators at 16 pt.
    const width = [...token.text].reduce((sum, char) => sum + (/[ .()/]/.test(char) ? 6 : 11), 0);
    return width > promptWidth;
  });
}

/** Pack the questions left to right, starting a fresh row for each wide prompt. */
export function fractionPlaces(
  band: Rect, count: number, faces: readonly Face[], place: (slot: Rect, align: "left" | "right") => TokenPlace,
): TokenPlace[] {
  if (count === 0) return [];
  const width = (band.w - GUTTER) / 2;
  const compact = place({ ...band, w: width }, "right");
  const promptWidth = compact.forms[0][0].text?.w ?? 0;
  const rows: { items: number; wide: boolean }[] = [];
  for (let i = 0; i < count; i++) {
    const wide = needsFullRow(faces[i], promptWidth);
    const last = rows.at(-1);
    if (!wide && last && !last.wide && last.items === 1) last.items++;
    else rows.push({ items: 1, wide });
  }

  const h = band.h / rows.length;
  return rows.flatMap(({ items, wide }, row) => Array.from({ length: items }, (_, column) =>
    place({ x: band.x + column * (width + GUTTER), y: band.y + row * h, w: wide ? band.w : width, h }, wide ? "left" : "right"),
  ));
}
