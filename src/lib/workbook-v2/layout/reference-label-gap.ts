import type { Ink } from "../contract";
import type { SnapshotSide } from "../bank/snapshot";
import type { PlannedSheet } from "./build-pages";
import { worksheetMathWidth } from "./worksheet-math-ink";
import { withReferenceFactGutter } from "./reference-fact-gutter";

export { REFERENCE_LABEL_GAP } from "./worksheet-math-ink";

export function referenceMathTextLeft(mark: Extract<Ink, { kind: "text" }>): number {
  const room = mark.rect.w - worksheetMathWidth(mark.text);
  return mark.rect.x + (mark.align === "center" ? room / 2 : mark.align === "right" ? room : 0);
}

export function referenceAlignedSheets(sheets: readonly PlannedSheet[]): PlannedSheet[] {
  return sheets.map(entry => {
    const align = (side: "front" | "back"): SnapshotSide => {
      const value = entry.sheet[side];
      const template = withReferenceFactGutter({ ...value.template, leftAnchored: true }, side, entry.items.filter(item => item.side === side));
      return { ...value, template };
    };
    return { ...entry, sheet: { ...entry.sheet, front: align("front"), back: align("back") } };
  });
}
