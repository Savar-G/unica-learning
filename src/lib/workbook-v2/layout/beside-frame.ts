import type { Rect, Side } from "../contract";
import { frame } from "./page-frame";
import type { ItemPlace } from "./template-types";

export const ROWS_BOTTOM = 700;

const ROOM = 1e-6;
const right = (r: Rect) => r.x + r.w;
const bottom = (r: Rect) => r.y + r.h;
export const isAcross = (a: Rect, b: Rect): boolean => a.x < right(b) - ROOM && b.x < right(a) - ROOM;
const overlaps = (a: Rect, b: Rect) => isAcross(a, b) && a.y < bottom(b) - ROOM && b.y < bottom(a) - ROOM;
const inside = (inner: Rect, outer: Rect) => inner.x >= outer.x - ROOM && inner.y >= outer.y - ROOM && right(inner) <= right(outer) + ROOM && bottom(inner) <= bottom(outer) + ROOM;

function rectsOf(value: unknown): Rect[] {
  if (Array.isArray(value)) return value.flatMap(rectsOf);
  if (value === null || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  if (typeof record.x === "number" && typeof record.y === "number" && typeof record.w === "number" && typeof record.h === "number") return [record as unknown as Rect];
  return Object.values(record).flatMap(rectsOf);
}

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
    if (bottom(out) > ROWS_BOTTOM + ROOM && isAcross(out, qr)) out = qr.x > out.x ? { ...out, w: qr.x - out.x } : { ...out, x: right(qr), w: right(out) - right(qr) };
    return overlaps(out, footer) ? { ...out, h: footer.y - out.y } : out;
  };
  const cut = { ...place, slot: clear(slot), ...(work ? { work: clear(work) } : {}) } as ItemPlace;
  const kept = [...printed, ...(work && "work" in cut && cut.work ? [cut.work] : [])];
  if (kept.some((r) => !inside(r, cut.slot)) || (work && "work" in cut && cut.work && (cut.work.w <= 0 || cut.work.h <= 0))) return { problem: "would have no room for its slot or its work beside the QR code and the page number" };
  return { place: cut };
}
