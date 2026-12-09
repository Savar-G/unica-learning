import type { Ink, Rect } from "../contract";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";

export const WORKSHEET_MATH_GAP = 4;
export const WORKSHEET_MATH_ROW_BASELINE = 5;
const role = PRINTED_ROLES.tokens;
const { size, tracking } = TYPE_ROLES[role];
const capHalfHeight = 0.355 * size;

export function worksheetMathWidth(text: string): number {
  const glyphs = [...text].length;
  // Typst applies tracking between glyphs, with no tracking after the final glyph.
  return glyphs * 0.6 * size + Math.max(0, glyphs - 1) * tracking;
}

export const worksheetMathBaseline = ({ y, h }: Rect): number => y + h / 2 + capHalfHeight;

export function worksheetMathText(
  text: string, x: number, baseline: number, w = worksheetMathWidth(text), align: "left" | "center" = "left",
): Ink {
  const h = /^\d+$/.test(text) ? 13.5 : 18;
  return { kind: "text", text, role, rect: { x, y: baseline - capHalfHeight - h / 2, w, h }, align };
}
