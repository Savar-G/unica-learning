import type { Answer, AnswerPart } from "./contract";

/** Labels in the order of the three printed ticks. */
export const SOLUTION_KINDS = ["two different real solutions", "one repeated solution", "two complex solutions"] as const;

function classification(discriminant: number) {
  if (discriminant > 0) return SOLUTION_KINDS[0];
  if (discriminant === 0) return SOLUTION_KINDS[1];
  return SOLUTION_KINDS[2];
}

/** A quadratic has both a written discriminant and one selected solution kind. */
export function discriminantAnswer(a: number, b: number, c: number): Answer | null {
  if (a === 0 || ![a, b, c].every(Number.isSafeInteger)) return null;
  const discriminant = Number(BigInt(b) ** BigInt(2) - BigInt(4) * BigInt(a) * BigInt(c));
  if (!Number.isSafeInteger(discriminant)) return null;
  return { parts: [
    { name: "discriminant", kind: "signed-number", value: String(discriminant) },
    { name: "solution-kind", kind: "solution-kind", value: classification(discriminant) },
  ] };
}

export function isDiscriminantAnswer(parts: readonly AnswerPart[]): boolean {
  if (parts.length !== 2) return false;
  const [number, choice] = parts;
  if (number.name !== "discriminant" || number.kind !== "signed-number" || choice.name !== "solution-kind" || choice.kind !== "solution-kind") return false;
  if (!/^(0|-?[1-9]\d*)$/.test(number.value) || !Number.isSafeInteger(Number(number.value))) return false;
  return choice.value === classification(Number(number.value));
}
