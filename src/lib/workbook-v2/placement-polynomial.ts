import { matchAnswer } from "./answer-kinds";
import { matchPolynomial, validFactoredProduct, validPolynomial } from "./polynomial-answer";

export const MAX_POLYNOMIAL_ANSWER_CHARS = 64;

export function polynomialResponse(boxes: readonly string[]): string | null {
  if (!Array.isArray(boxes) || boxes.length !== 1) return null;
  const [text] = boxes;
  if (typeof text !== "string" || text.length > MAX_POLYNOMIAL_ANSWER_CHARS || /[\u0000-\u001f\u007f]/.test(text)) return null;
  return text.trim() || null;
}

export function isCollectedPolynomialKey(value: string): boolean {
  return polynomialResponse([value]) === value && validPolynomial(value);
}

export function matchesCollectedPolynomial(text: string, expected: string): boolean {
  const marked = matchPolynomial(text, expected);
  return marked?.right === true && marked.note !== "reduce";
}

export function isCompleteFactorizationKey(value: string): boolean {
  return polynomialResponse([value]) === value && validFactoredProduct(value);
}

export function matchesCompleteFactorization(text: string, expected: string): boolean {
  return matchAnswer(text, { name: "answer", kind: "simplified-expression", value: expected })?.result === "right";
}
