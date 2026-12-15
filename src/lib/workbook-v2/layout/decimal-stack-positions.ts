import type { ColumnFace } from "../contract";

const decimalPlaces = (operand: string): number => (operand.split(".")[1] ?? "").length;
export const isDecimalStack = ({ top, bottom }: ColumnFace): boolean => top.includes(".") || bottom.includes(".");
export const columnSignInset = (face: ColumnFace, inset: number): number => isDecimalStack(face) ? inset - 3 : inset;

/** Right-align products. For addition and subtraction, reserve the missing places after each operand. */
export function columnTrailingPlaces({ top, sign, bottom }: ColumnFace): readonly [number, number] {
  const upper = decimalPlaces(top), lower = decimalPlaces(bottom);
  const widest = Math.max(upper, lower);
  if (sign === "×" || widest === 0) return [0, 0];
  return [upper ? widest - upper : widest + 1, lower ? widest - lower : widest + 1];
}
