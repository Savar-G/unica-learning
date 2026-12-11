import { PRINT_RULES, contentLeft, type Side } from "../contract";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame } from "./page-frame";
import type { EndBlankLayout, PageTemplate, TokenPlace } from "./template-types";

export const WIDE_FACTS_ID = "facts-2x10-wide-answer";
const COLUMNS = 2;
const CAPACITY = 20;
const TOP = 90;
const COLUMN_STEP = 226;
const COLUMN_INSET_AT_SPINE = 3;
type FactPlace = (layout: EndBlankLayout, x: number, y: number) => TokenPlace;

/** Across each row, the left question is read before the right question. */
export function wideFactPlaces(side: Side, count: number, place: FactPlace): TokenPlace[] {
  const rows = Math.ceil(count / COLUMNS);
  const pitch = (ROWS_BOTTOM - TOP) / rows;
  const layout: EndBlankLayout = {
    columns: COLUMNS, texts: [33, 13, 36, 13], gap: 0, width: COLUMN_STEP - COLUMN_INSET_AT_SPINE,
    rows: { top: TOP, pitch, count: rows }, run: "book",
  };
  const step = COLUMN_STEP - (side === "back" ? COLUMN_INSET_AT_SPINE : 0);
  return Array.from({ length: count }, (_, i) =>
    place(layout, contentLeft(side) + (i % COLUMNS) * step, TOP + Math.floor(i / COLUMNS) * pitch));
}

export function wideFacts(place: FactPlace): PageTemplate<TokenPlace> {
  const side = (s: Side) => ({ frame: frame(s), places: wideFactPlaces(s, CAPACITY, place) });
  const { minWidth, perCharacter, extra } = PRINT_RULES.answer;
  return {
    id: WIDE_FACTS_ID, faces: ["equation"],
    holds: { "places in its line": 5, "characters in a number": 3, "characters in an answer": Math.floor((minWidth - extra) / perCharacter) },
    sides: { front: side("front"), back: side("back") },
  };
}
