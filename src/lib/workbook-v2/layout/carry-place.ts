// The carry place above the tens of a stack (Carry-final), for the first row of stacks below a worked example that carries.
import { PRINT_RULES, type Rect } from "../contract";
import type { ColumnPlace } from "./template-types";
import { STACK_TOP_LINE } from "./templates";

/** A square over the middle of the tens cell of a stack, its top `above` the baseline of its top line. A stack of one place has none. */
export function carryPlaceOf(place: ColumnPlace): Rect | null {
  const tens = place.topCells[place.topCells.length - 2];
  if (!tens) return null;
  const { size, above } = PRINT_RULES.carry;
  return { x: tens.x + tens.w / 2 - size / 2, y: place.answer.y - STACK_TOP_LINE - above, w: size, h: size };
}
