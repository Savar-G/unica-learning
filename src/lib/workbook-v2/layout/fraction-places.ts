import { notationText } from "../notation";
import type { Face, Rect } from "../contract";
import { tokenRole } from "../type-roles";
import type { ItemPlace, TokenPlace } from "./templates";
import { roleTextWidth } from "./text-width";

const SLOT_WIDTH = 291;
export const COMPACT_TEXT_WIDTH = 77.9;
const COMPACT_NOTATION_CHARACTERS = 13;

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

export function placeForFace(place: ItemPlace, face: Face): ItemPlace {
  if (face.kind === "equation" && "forms" in place && place.linkedFact && face.tokens.length === 11) return place.linkedFact;
  if (face.kind === "fields" && "forms" in place && place.fieldsVariant) return place.fieldsVariant;
  if (face.kind === "column" && "forms" in place && place.columnVariant) return place.columnVariant;
  return "forms" in place && place.longPrompt && needsLongPrompt(face) ? place.longPrompt : place;
}

export const needsLongPrompt = (face: Face): boolean => face.kind === "equation" &&
  face.tokens.some(token => ("text" in token && roleTextWidth(token.text, tokenRole(token.text)) > COMPACT_TEXT_WIDTH)
    || ("notation" in token && [...notationText(token.notation)].length > COMPACT_NOTATION_CHARACTERS));
