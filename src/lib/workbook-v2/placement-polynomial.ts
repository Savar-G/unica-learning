import { matchAnswer } from "./answer-kinds";
import { matchesFactoredPolynomial, matchPolynomial, validFactoredProduct, validPolynomial } from "./polynomial-answer";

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

/** What the child means by the typed text. The screen shows x² and a phone keyboard hides ^, so a child may type x2,
 * x**2 or x^(2), a capital X, square brackets or another dot; each has one meaning here. One pair of brackets around the
 * whole answer changes nothing. Used for marking only: the saved answer keeps what the child typed. */
function typedExpression(text: string): string {
  const written = text.trim().replace(/[A-Z]/g, letter => letter.toLowerCase())
    .replace(/\[/g, "(").replace(/\]/g, ")").replace(/[⋅∙•]/g, "·")
    .replace(/\*\*/g, "^").replace(/\^\((\d+)\)/g, "^$1").replace(/([a-z])(\d)/g, "$1^$2");
  if (!written.startsWith("(")) return written;
  let depth = 0;
  for (let i = 0; i < written.length; i++) {
    if (written[i] === "(") depth++;
    // The first bracket closes here. Only a pair that closes at the very end encloses the whole answer.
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

/** The same polynomial left as a product, where the question accepts that form. */
export function matchesFactoredResponse(text: string, expected: string): boolean {
  return matchesFactoredPolynomial(typedExpression(text), expected);
}

export function isCompleteFactorizationKey(value: string): boolean {
  return polynomialResponse([value]) === value && validFactoredProduct(value);
}

/** Placement credits only a finished factorization. The workbook counts a right value with a note (such as an
 * unreduced 2(x+2/2) for 2(x+1)) as right; the note means the form is unfinished, so placement marks it wrong. */
export function matchesCompleteFactorization(text: string, expected: string): boolean {
  const marked = matchAnswer(typedExpression(text), { name: "answer", kind: "simplified-expression", value: expected });
  return marked?.result === "right" && marked.note === undefined;
}
