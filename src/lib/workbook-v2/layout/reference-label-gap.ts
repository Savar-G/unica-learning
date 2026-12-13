import type { Ink } from "../contract";
import { worksheetMathWidth } from "./worksheet-math-ink";

// PDF text bounding boxes from the Level 5 print reference, in points.
export const REFERENCE_LABEL_GAP = { equation: 4.33, stackedRewrite: 6.44, tolerance: 0.05 } as const;

export function referenceMathTextLeft(mark: Extract<Ink, { kind: "text" }>): number {
  const room = mark.rect.w - worksheetMathWidth(mark.text);
  return mark.rect.x + (mark.align === "center" ? room / 2 : mark.align === "right" ? room : 0);
}
