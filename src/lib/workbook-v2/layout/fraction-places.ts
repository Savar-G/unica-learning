import { notationText } from "../notation";
import type { Face, Rect } from "../contract";
import type { ItemPlace, TokenPlace } from "./templates";

// The left prompt reaches the outer quarter while the row still fits grouped fractions and a mixed-number box.
const SLOT_WIDTH = 291;
const COMPACT_PROMPT_CHARACTERS = 16;
// Typed notation prints about 5.8 points a character at the size of its role: the compact place holds 13 of them.
const COMPACT_NOTATION_CHARACTERS = 13;

/** Stagger the columns so two wide writing areas do not have to share the same row. */
export function fractionPlaces(band: Rect, count: number, place: (slot: Rect, align: "left" | "right") => TokenPlace): TokenPlace[] {
  const rowHeight = band.h / count;
  return Array.from({ length: count }, (_, row) => {
    const offset = count === 1 ? (band.w - SLOT_WIDTH) / 2 : row % 2 === 1 ? band.w - SLOT_WIDTH : 0;
    const y = band.y + row * rowHeight;
    return {
      ...place({ x: band.x + offset, y, w: SLOT_WIDTH, h: rowHeight }, "right"),
      longPrompt: place({ x: band.x, y, w: band.w, h: rowHeight }, "left"),
    };
  });
}

/** The staggered slots have a row each, so a long prompt can use the full row. */
export function placeForFace(place: ItemPlace, face: Face): ItemPlace {
  return "forms" in place && place.longPrompt && needsLongPrompt(face) ? place.longPrompt : place;
}

/** Whether an equation is too long for the compact place of a staggered row: it then takes the full row, from the left. */
export const needsLongPrompt = (face: Face): boolean => face.kind === "equation" &&
  face.tokens.some(token => ("text" in token && token.text.length > COMPACT_PROMPT_CHARACTERS)
    || ("notation" in token && [...notationText(token.notation)].length > COMPACT_NOTATION_CHARACTERS));
