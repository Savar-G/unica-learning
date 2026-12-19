import { matchAnswer } from "./answer-kinds";
import { matchesFactoredPolynomial, matchPolynomial, validFactoredProduct, validPolynomial } from "./polynomial-answer";

export const MAX_POLYNOMIAL_ANSWER_CHARS = 64;

// External (Browsers): String.prototype.isWellFormed is absent in Firefox < 119 and Safari < 16.4, requiring a manual UTF-16 surrogate check.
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

export function polynomialResponse(boxes: readonly string[]): string | null {
  if (!Array.isArray(boxes) || boxes.length !== 1) return null;
  const [text] = boxes;
  if (typeof text !== "string" || text.length > MAX_POLYNOMIAL_ANSWER_CHARS || /[\u0000-\u001f\u007f]/.test(text) || !isWellFormedUtf16(text)) return null;
  return text.trim() || null;
}

function typedExpression(text: string): string {
  const written = text.trim().replace(/[A-Z]/g, letter => letter.toLowerCase())
    .replace(/\[/g, "(").replace(/\]/g, ")").replace(/[⋅∙•]/g, "·")
    .replace(/\*\*/g, "^").replace(/\^\((\d+)\)/g, "^$1").replace(/([a-z])(\d)/g, "$1^$2");
  if (!written.startsWith("(")) return written;
  let depth = 0;
  for (let i = 0; i < written.length; i++) {
    if (written[i] === "(") depth++;
    else if (written[i] === ")" && --depth === 0) return i === written.length - 1 ? written.slice(1, -1).trim() : written;
  }
  return written;
}

export function isCollectedPolynomialKey(value: string): boolean {
  return polynomialResponse([value]) === value && validPolynomial(value);
}

export function matchesCollectedPolynomial(text: string, expected: string): boolean {
  const marked = matchPolynomial(typedExpression(text), expected);
  return marked?.right === true && marked.note === undefined;
}

export function matchesFactoredResponse(text: string, expected: string): boolean {
  return matchesFactoredPolynomial(typedExpression(text), expected);
}

export function isCompleteFactorizationKey(value: string): boolean {
  return polynomialResponse([value]) === value && validFactoredProduct(value);
}

export function matchesCompleteFactorization(text: string, expected: string): boolean {
  const marked = matchAnswer(typedExpression(text), { name: "answer", kind: "simplified-expression", value: expected });
  return marked?.result === "right" && marked.note === undefined;
}
