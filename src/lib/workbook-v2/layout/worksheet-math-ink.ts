import { PRINT_RULES, type Ink, type Rect } from "../contract";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";

export const WORKSHEET_MATH_GAP = 4;
export const LEVEL_SIX_EQUALS_CLEARANCE = 4.8;
export const WORKSHEET_MATH_ROW_BASELINE = 5;
export const REFERENCE_LABEL_GAP = { equation: 4.33, stackedRewrite: 6.44, tolerance: 0.05 } as const;
const role = PRINTED_ROLES.tokens;
const { size, tracking } = TYPE_ROLES[role];
const capHalfHeight = 0.355 * size;

export const WORKSHEET_EQUALS_RIGHT_BEARING = 0.08 * size;
export const WORKSHEET_EQUALS_BOX_GAP =
  WORKSHEET_MATH_GAP - WORKSHEET_EQUALS_RIGHT_BEARING + PRINT_RULES.answer.outline / 2;

export const SOURCE_BOX_ROOM = 6;

export const equalsBoxGap = (sourceLayout = false): number => WORKSHEET_EQUALS_BOX_GAP + (sourceLayout ? SOURCE_BOX_ROOM : 0);

export const worksheetAnswerGap = (last: string, sourceLayout = false): number =>
  last.endsWith("=") ? equalsBoxGap(sourceLayout) : WORKSHEET_MATH_GAP;

export const worksheetMinus = (text: string): string =>
  text.replace(/^-|(?<=\s)-(?=\s)|(?<=[\d)x])-(?=[\d(x])/g, "−");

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

export const fixedMathWidth = (text: string): number => [...text].length * 0.6 * size;

export const worksheetMathBaseline = ({ y, h }: Rect): number => y + h / 2 + capHalfHeight;

export function worksheetMathText(
  text: string, x: number, baseline: number, w = worksheetMathWidth(text), align: "left" | "center" = "left",
): Ink {
  const h = /^\d+$/.test(text) ? 13.5 : 18;
  return { kind: "text", text, role, rect: { x, y: baseline - capHalfHeight - h / 2, w, h }, align };
}
