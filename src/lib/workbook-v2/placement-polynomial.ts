import { matchAnswer } from "./answer-kinds";
import { matchPolynomial, validFactoredProduct, validPolynomial } from "./polynomial-answer";

export const MAX_POLYNOMIAL_ANSWER_CHARS = 64;

/** ES5-safe well-formed UTF-16 check (String.prototype.isWellFormed is absent in Firefox < 119 / Safari < 16.4). */
function isWellFormedUtf16(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

/** The one typed expression, or null. Control characters and unpaired UTF-16 surrogates never reach a reader or jsonb. */
export function polynomialResponse(boxes: readonly string[]): string | null {
  if (!Array.isArray(boxes) || boxes.length !== 1) return null;
  const [text] = boxes;
  if (typeof text !== "string" || text.length > MAX_POLYNOMIAL_ANSWER_CHARS || /[\u0000-\u001f\u007f]/.test(text) || !isWellFormedUtf16(text)) return null;
  return text.trim() || null;
}

export function isCollectedPolynomialKey(value: string): boolean {
  return polynomialResponse([value]) === value && validPolynomial(value);
}

export function matchesCollectedPolynomial(text: string, expected: string): boolean {
  const marked = matchPolynomial(text, expected);
  return marked?.right === true && marked.note === undefined;
}

export function isCompleteFactorizationKey(value: string): boolean {
  return polynomialResponse([value]) === value && validFactoredProduct(value);
}

/** Placement credits only a finished factorization. The workbook counts a right value with a note (such as an
 * unreduced 2(x+2/2) for 2(x+1)) as right; the note means the form is unfinished, so placement marks it wrong. */
export function matchesCompleteFactorization(text: string, expected: string): boolean {
  const marked = matchAnswer(text, { name: "answer", kind: "simplified-expression", value: expected });
  return marked?.result === "right" && marked.note === undefined;
}
