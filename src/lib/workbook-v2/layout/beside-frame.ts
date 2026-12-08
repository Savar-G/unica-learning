// A row that a note moves below the bottom of the rows runs beside the QR code (Carry-final: the note after row 1 of a
// carry page moves row 3 lower). A rectangle of a question may go below the bottom of the rows only where it does not
// stand over the QR code across the page, and never over the QR code with its quiet zone or over the page number. The slot
// and the work area of a question are cut to clear them; what the question prints is never moved or cut.
import type { Rect, Side } from "../contract";
import { frame } from "./page-frame";
import type { ItemPlace } from "./template-types";

/** The bottom of the rows of questions of a page. Only a row that a note moves goes lower (besideFrame). */
export const ROWS_BOTTOM = 700;

const ROOM = 1e-6;
const right = (r: Rect) => r.x + r.w;
const bottom = (r: Rect) => r.y + r.h;
/** Whether two rectangles share a part of their widths: one stands over the other across the page. */
export const isAcross = (a: Rect, b: Rect): boolean => a.x < right(b) - ROOM && b.x < right(a) - ROOM;
const overlaps = (a: Rect, b: Rect) => isAcross(a, b) && a.y < bottom(b) - ROOM && b.y < bottom(a) - ROOM;
const inside = (inner: Rect, outer: Rect) => inner.x >= outer.x - ROOM && inner.y >= outer.y - ROOM && right(inner) <= right(outer) + ROOM && bottom(inner) <= bottom(outer) + ROOM;

/** Every rectangle of a value, at any depth. */
function rectsOf(value: unknown): Rect[] {
  if (Array.isArray(value)) return value.flatMap(rectsOf);
  if (value === null || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  if (typeof record.x === "number" && typeof record.y === "number" && typeof record.w === "number" && typeof record.h === "number") return [record as unknown as Rect];
  return Object.values(record).flatMap(rectsOf);
}

/**
 * A place whose slot ends below the bottom of the rows, with its slot and its work area cut to clear the QR code and the
 * page number of its side, or why it cannot stand there. A place above the bottom of the rows does not change.
 */
export function besideFrame(place: ItemPlace, side: Side): { place: ItemPlace } | { problem: string } {
  if (bottom(place.slot) <= ROWS_BOTTOM + ROOM) return { place };
  const { qr, footer } = frame(side);
  const { slot, ...rest } = place;
  const work = "work" in place && place.work ? place.work : null;
  const printed = rectsOf({ ...rest, work: null });
  if (printed.some((r) => bottom(r) > ROWS_BOTTOM + ROOM && isAcross(r, qr))) return { problem: "would stand over the QR code below the bottom of the rows" };
  if (printed.some((r) => overlaps(r, footer))) return { problem: "would stand over the page number" };
  const clear = (r: Rect): Rect => {
    let out = r;
    // The QR code is at the outer side: the part of the rectangle over it, across the page, is cut off.
    if (bottom(out) > ROWS_BOTTOM + ROOM && isAcross(out, qr)) out = qr.x > out.x ? { ...out, w: qr.x - out.x } : { ...out, x: right(qr), w: right(out) - right(qr) };
    return overlaps(out, footer) ? { ...out, h: footer.y - out.y } : out;
  };
  const cut = { ...place, slot: clear(slot), ...(work ? { work: clear(work) } : {}) } as ItemPlace;
  const kept = [...printed, ...(work && "work" in cut && cut.work ? [cut.work] : [])];
  if (kept.some((r) => !inside(r, cut.slot)) || (work && "work" in cut && cut.work && (cut.work.w <= 0 || cut.work.h <= 0))) return { problem: "would have no room for its slot or its work beside the QR code and the page number" };
  return { place: cut };
}
