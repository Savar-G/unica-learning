import { PRINT_RULES, type Rect } from "../contract";
import type { ColumnPlace } from "./template-types";
import { STACK_TOP_LINE } from "./templates";

export function carryPlaceOf(place: ColumnPlace): Rect | null {
  const tens = place.topCells[place.topCells.length - 2];
  if (!tens) return null;
  const { size, above } = PRINT_RULES.carry;
  return { x: tens.x + tens.w / 2 - size / 2, y: place.answer.y - STACK_TOP_LINE - above, w: size, h: size };
}
