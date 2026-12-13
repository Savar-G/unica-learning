import { PRINT_RULES, type Ink, type Rect } from "../contract";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";

export const WORKSHEET_MATH_GAP = 4;
export const WORKSHEET_MATH_ROW_BASELINE = 5;
// PDF text bounding boxes from the Level 5 print reference, in points.
export const REFERENCE_LABEL_GAP = { equation: 4.33, stackedRewrite: 6.44, tolerance: 0.05 } as const;
const role = PRINTED_ROLES.tokens;
const { size, tracking } = TYPE_ROLES[role];
const capHalfHeight = 0.355 * size;

// Geist Mono Regular's equals sign ends at 520 of its 600 advance units per 1000 em.
export const WORKSHEET_EQUALS_RIGHT_BEARING = 0.08 * size;
export const WORKSHEET_EQUALS_BOX_GAP =
  WORKSHEET_MATH_GAP - WORKSHEET_EQUALS_RIGHT_BEARING + PRINT_RULES.answer.outline / 2;

export const worksheetAnswerGap = (last: string): number =>
  last.endsWith("=") ? WORKSHEET_EQUALS_BOX_GAP : WORKSHEET_MATH_GAP;

/** Keep the text advance for drawing and use the glyph's right edge for the reach check. */
export function worksheetMathInkRect(mark: Ink): Rect {
  if (mark.kind === "text" && mark.role === role && mark.align === "left" &&
      mark.text.endsWith("=") && mark.rect.w >= worksheetMathWidth(mark.text) - 0.01) {
    return { ...mark.rect, w: worksheetMathWidth(mark.text) - WORKSHEET_EQUALS_RIGHT_BEARING };
  }
  return mark.rect;
}

export function worksheetMathWidth(text: string): number {
  const glyphs = [...text].length;
  // Typst applies tracking between glyphs, with no tracking after the final glyph.
  return glyphs * 0.6 * size + Math.max(0, glyphs - 1) * tracking;
}

// The mixed division template preserves the approved fixed-width math cells.
export const fixedMathWidth = (text: string): number => [...text].length * 0.6 * size;

export const worksheetMathBaseline = ({ y, h }: Rect): number => y + h / 2 + capHalfHeight;

export function worksheetMathText(
  text: string, x: number, baseline: number, w = worksheetMathWidth(text), align: "left" | "center" = "left",
): Ink {
  const h = /^\d+$/.test(text) ? 13.5 : 18;
  return { kind: "text", text, role, rect: { x, y: baseline - capHalfHeight - h / 2, w, h }, align };
}
