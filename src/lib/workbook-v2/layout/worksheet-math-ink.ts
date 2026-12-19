import { PRINT_RULES, type Ink, type Rect } from "../contract";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";

export const WORKSHEET_MATH_GAP = 4;
export const LEVEL_SIX_EQUALS_CLEARANCE = 4.8;
export const WORKSHEET_MATH_ROW_BASELINE = 5;
const role = PRINTED_ROLES.tokens;
const { size, tracking } = TYPE_ROLES[role];
const capHalfHeight = 0.355 * size;

export const WORKSHEET_EQUALS_RIGHT_BEARING = 0.08 * size;
export const WORKSHEET_EQUALS_BOX_GAP =
  WORKSHEET_MATH_GAP - WORKSHEET_EQUALS_RIGHT_BEARING + PRINT_RULES.answer.outline / 2;

export const worksheetAnswerGap = (last: string, fullAdvanceClearance = false): number => {
  if (!last.endsWith("=")) return WORKSHEET_MATH_GAP;
  return fullAdvanceClearance
    ? LEVEL_SIX_EQUALS_CLEARANCE + PRINT_RULES.answer.outline / 2
    : WORKSHEET_EQUALS_BOX_GAP;
};

export function worksheetMathInkRect(mark: Ink): Rect {
  if (mark.kind === "text" && mark.role === role && mark.align === "left" &&
      mark.text.endsWith("=") && mark.rect.w >= worksheetMathWidth(mark.text) - 0.01) {
    return { ...mark.rect, w: worksheetMathWidth(mark.text) - WORKSHEET_EQUALS_RIGHT_BEARING };
  }
  return mark.rect;
}

export function worksheetMathWidth(text: string): number {
  const glyphs = [...text].length;
  // External (Typst): applies letter tracking strictly between glyphs with no trailing tracking after the final glyph.
  return glyphs * 0.6 * size + Math.max(0, glyphs - 1) * tracking;
}

export function worksheetEquationPieces(text: string): string[] {
  return / =|= /.test(text) ? text.split(/ *(=) */).filter(Boolean) : [text];
}

export const fixedMathWidth = (text: string): number => [...text].length * 0.6 * size;

export const worksheetMathBaseline = ({ y, h }: Rect): number => y + h / 2 + capHalfHeight;

export function worksheetMathText(
  text: string, x: number, baseline: number, w = worksheetMathWidth(text), align: "left" | "center" = "left",
): Ink {
  const h = /^\d+$/.test(text) ? 13.5 : 18;
  return { kind: "text", text, role, rect: { x, y: baseline - capHalfHeight - h / 2, w, h }, align };
}
