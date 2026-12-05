import type { Rect } from "../contract";

// The left prompt reaches the outer quarter while the row still fits grouped fractions and a mixed-number box.
const SLOT_WIDTH = 329;

/** Stagger the columns so two wide writing areas do not have to share the same row. */
export function fractionSlots(band: Rect, count: number): Rect[] {
  const rowHeight = band.h / count;
  return Array.from({ length: count }, (_, row) => {
    const offset = count === 1 ? (band.w - SLOT_WIDTH) / 2 : row % 2 === 1 ? band.w - SLOT_WIDTH : 0;
    return { x: band.x + offset, y: band.y + row * rowHeight, w: SLOT_WIDTH, h: rowHeight };
  });
}
