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
function needsFullRow(face: Face, promptWidth: number): boolean {
  if (face.kind !== "equation") return false;
  return face.tokens.some(token => {
    if ("blank" in token) return false;
    if (faceTokenText(token).length > COMPACT_PROMPT_CHARACTERS) return true;
    if ("notation" in token) return notationWidth(token.notation) > promptWidth;
    // Upper bounds for the Geist advances of digits, operators and separators at 16 pt.
    const width = [...token.text].reduce((sum, char) => sum + (/[ .()/]/.test(char) ? 6 : 11), 0);
    return width > promptWidth;
  });
}

/** Choose one width for the side, then lay out questions in reading order. */
export function fractionPlaces(
  band: Rect, count: number, faces: readonly Face[], place: (slot: Rect, align: "left" | "right") => TokenPlace,
): TokenPlace[] {
  if (count === 0) return [];
  const halfWidth = (band.w - GUTTER) / 2;
  const compact = place({ ...band, w: halfWidth }, "right");
  const promptWidth = compact.forms[0][0].text?.w ?? 0;
  const fullWidth = count === 1 || faces.slice(0, count).some(face => needsFullRow(face, promptWidth));
  const columns = fullWidth ? 1 : 2;
  const w = fullWidth ? band.w : halfWidth;
  const h = band.h / Math.ceil(count / columns);

  return Array.from({ length: count }, (_, i) =>
    place({
      x: band.x + (i % columns) * (w + GUTTER),
      y: band.y + Math.floor(i / columns) * h,
      w, h,
    }, fullWidth ? "left" : "right"),
  );
}
