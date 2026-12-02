import type { Answer, AnswerPart } from "./contract";

/** Labels in the order of the three printed ticks. */
export const SOLUTION_KINDS = ["two different real solutions", "one repeated solution", "two complex solutions"] as const;

/** A quadratic has both a written discriminant and one selected solution kind. */
export function discriminantAnswer(a: number, b: number, c: number): Answer | null {
  if (a === 0 || ![a, b, c].every(Number.isSafeInteger)) return null;
  const determinant = BigInt(b) ** BigInt(2) - BigInt(4) * BigInt(a) * BigInt(c);
  if (!Number.isSafeInteger(Number(determinant))) return null;
  return { parts: [
    { name: "discriminant", kind: "signed-number", value: String(determinant) },
    { name: "solution-kind", kind: "solution-kind", value: SOLUTION_KINDS[determinant > 0 ? 0 : determinant === BigInt(0) ? 1 : 2] },
  ] };
}

export function isDiscriminantAnswer(parts: readonly AnswerPart[]): boolean {
  if (parts.length !== 2) return false;
  const [number, choice] = parts;
  if (number.name !== "discriminant" || number.kind !== "signed-number" || choice.name !== "solution-kind" || choice.kind !== "solution-kind") return false;
  if (!/^(0|-?[1-9]\d*)$/.test(number.value) || !Number.isSafeInteger(Number(number.value))) return false;
  const value = Number(number.value);
  return choice.value === SOLUTION_KINDS[value > 0 ? 0 : value === 0 ? 1 : 2];
}
