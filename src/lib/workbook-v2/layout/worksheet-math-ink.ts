import type { Ink } from "../contract";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";

export const WORKSHEET_MATH_GAP = 4;
const role = PRINTED_ROLES.tokens;
const size = TYPE_ROLES[role].size;

export const worksheetMathWidth = (text: string): number => [...text].length * 0.6 * size;

export function worksheetMathText(
  text: string, x: number, baseline: number, w = worksheetMathWidth(text), align: "left" | "center" = "left",
): Ink {
  const h = /^\d+$/.test(text) ? 13.5 : 18;
  return { kind: "text", text, role, rect: { x, y: baseline - 0.355 * size - h / 2, w, h }, align };
}
