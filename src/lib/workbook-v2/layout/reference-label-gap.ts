import type { Ink } from "../contract";
import type { SnapshotSide } from "../bank/snapshot";
import type { PlannedSheet } from "./build-pages";
import { worksheetMathWidth } from "./worksheet-math-ink";

export { REFERENCE_LABEL_GAP } from "./worksheet-math-ink";

export function referenceMathTextLeft(mark: Extract<Ink, { kind: "text" }>): number {
  const room = mark.rect.w - worksheetMathWidth(mark.text);
  return mark.rect.x + (mark.align === "center" ? room / 2 : mark.align === "right" ? room : 0);
}

export function referenceAlignedSheets(sheets: readonly PlannedSheet[]): PlannedSheet[] {
  const align = (side: SnapshotSide): SnapshotSide => ({ ...side, template: { ...side.template, leftAnchored: true } });
  return sheets.map(entry => ({
    ...entry, sheet: { ...entry.sheet, front: align(entry.sheet.front), back: align(entry.sheet.back) },
  }));
}
