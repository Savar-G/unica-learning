import type { Face, Side } from "../contract";
import { isBookFractionTemplate } from "./guided-fraction";
import { sidePlaces, type PageTemplate } from "./templates";

interface FractionSide {
  template: PageTemplate;
  rowOrder?: "authored";
  note?: unknown;
  rows: readonly { items: number }[];
}

export interface AssignedFractionSlots { side: Side; count: number; start: number; end: number }

export function assignedFractionSlots(side: Side, page: FractionSide, rowIndex: number): AssignedFractionSlots | undefined {
  const { template, rows, rowOrder, note } = page;
  if (rowOrder !== "authored" || note || !isBookFractionTemplate(template.id)) return;
  const count = rows.reduce((sum, row) => sum + row.items, 0);
  if (count > template.sides[side].places.length) return;
  const start = rows.slice(0, rowIndex).reduce((sum, row) => sum + row.items, 0);
  return { side, count, start, end: start + rows[rowIndex].items };
}

export function fractionRowPlaces(template: PageTemplate, face: Face, slots: AssignedFractionSlots) {
  const { side, count, start, end } = slots;
  const faces = Array<Face>(end).fill(face);
  return sidePlaces(template, side, count, undefined, faces).places.slice(start, end)
    .map((place, index) => ({ place, number: start + index + 1 }));
}
