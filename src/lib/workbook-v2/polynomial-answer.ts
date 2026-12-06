// A collected polynomial with rational coefficients. Compare monomials exactly, and keep
// form errors separate from value: a repeated like term still needs collecting.
import { greatestCommonDivisor } from "./contract";

interface Polynomial { terms: Map<string, string>; collected: boolean; reduce: boolean }

const SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const normalizedPowers = (written: string) =>
  written.replace(/([a-z])([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_, letter: string, digits: string) =>
    letter + "^" + [...digits].map(digit => SUPERSCRIPT_DIGITS.indexOf(digit)).join(""));
function readPolynomial(written: string): Polynomial | null {
  const raw = normalizedPowers(written);
  if (raw.length > 256) return null;
  const text = raw.trim().replace(/[−–]/g, "-").replace(/⁄/g, "/").replace(/²/g, "^2").replace(/³/g, "^3");
  // Spaces can surround operations. A space must never join two digits into a number.
  if (/\d\s+\d/.test(text)) return null;
  // A numeric coefficient may also be an explicit factor after one or more letters.
  // Move only a single written coefficient; arithmetic left between numbers is unfinished.
  const ordered = text.replace(/\s+/g, "").replace(
    /(^|[+-])((?:[a-z](?:\^[1-9]\d?)?(?:[×·*](?=[a-z]))?)+)[×·*]([+-]?)(\d+(?:\/\d+)?)(?=[×·*][a-z]|[+-]|$)/g,
    (_, termSign: string, letters: string, coefficientSign: string, magnitude: string, offset: number) => {
      const negative = (termSign === "-") !== (coefficientSign === "-");
      return (negative ? "-" : offset === 0 ? "" : "+") + magnitude + letters;
    },
  );
  const compact = ordered.replace(/([a-z])(?:[×·*])(?=[a-z])/g, "$1").replace(/(\d)(?:[×·*])(?=[a-z])/g, "$1");
  if (!compact) return null;
  const token = /([+-]?)(?:(\d+)(?:\/(\d+))?)?((?:[a-z](?:\^[1-9]\d?)?)*)(?:\/(\d+))?/gy;
  const terms = new Map<string, string>();
  let collected = true, reduce = false;
  while (token.lastIndex < compact.length) {
    const start = token.lastIndex;
    const match = token.exec(compact);
    if (!match || (!match[2] && !match[4]) || (start > 0 && !match[1])) return null;
    // A numeric denominator can follow the coefficient or the entire monomial.
    if (match[5] && (!match[4] || match[3])) return null;
    const numerator = Number(match[2] ?? 1), denominator = Number(match[3] ?? match[5] ?? 1);
    if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator === 0) return null;
    const divisor = greatestCommonDivisor(numerator, denominator);
    reduce ||= divisor > 1;
    const powers = new Map<string, number>();
    for (const [, letter, exponent] of match[4].matchAll(/([a-z])(?:\^([1-9]\d?))?/g)) {
      if (powers.has(letter)) collected = false;
      powers.set(letter, (powers.get(letter) ?? 0) + Number(exponent ?? 1));
    }
    const key = [...powers.keys()].sort().map(letter => letter + powers.get(letter)).join("");
    if (terms.has(key) || (numerator === 0 && compact !== "0")) collected = false;
    terms.set(key, String((match[1] === "-" ? -1 : 1) * numerator / divisor) + "/" + denominator / divisor);
  }
  return { terms, collected, reduce };
}

export function validPolynomial(value: string): boolean {
  const polynomial = readPolynomial(value);
  return Boolean(polynomial?.collected && !polynomial.reduce);
}

export function matchPolynomial(text: string, expected: string) {
  const actual = readPolynomial(text), key = readPolynomial(expected);
  if (!actual || !key) return null;
  const right = actual.collected && actual.terms.size === key.terms.size && [...key.terms].every(([term, coefficient]) => actual.terms.get(term) === coefficient);
  return { value: text.trim(), right, ...(right && actual.reduce ? { note: "reduce" as const } : {}) };
}

// A greatest common monomial factor times a collected primitive polynomial.
// The same two factors can be written in either order.
const outerFactor = String.raw`([+-]?(?:\d+(?:x(?:\^[2-9])?)?|x(?:\^[2-9])?))`;
const leftFactor = new RegExp(String.raw`^${outerFactor}\s*[×·*]?\s*\(([^()]+)\)$`);
const rightFactor = new RegExp(String.raw`^\(([^()]+)\)\s*[×·*]?\s*${outerFactor}$`);
const canonicalFactor = new RegExp(String.raw`^${outerFactor}(\([^()]+\))$`);

function factorization(text: string) {
  const raw = normalizedPowers(text.trim()).replace(/[−–]/g, "-");
  if (raw.length > 256) return null;
  const left = leftFactor.exec(raw);
  const right = rightFactor.exec(raw);
  if (!left && !right) return null;
  const outside = left ? left[1] : right![2];
  const [digits, power = ""] = outside.split("x");
  const variable = outside.includes("x");
  const factor = digits === "-" ? -1 : Number(digits === "+" || !digits ? 1 : digits);
  const polynomial = readPolynomial(left ? left[2] : right![1]);
  if (!polynomial || !Number.isSafeInteger(factor) || !factor || (!variable && Math.abs(factor) < 2)) return null;
  let gcd = 0;
  const terms = new Map<string, bigint>();
  for (const [monomial, coefficient] of polynomial.terms) {
    const [top, bottom] = coefficient.split("/").map(Number);
    if (bottom !== 1) return null;
    gcd = greatestCommonDivisor(gcd, top);
    // Keep the external power separate. A leftover common x in the bracket
    // makes the factorization incomplete even when the product is equal.
    terms.set((variable ? `x${power}:` : ":") + monomial, BigInt(factor) * BigInt(top));
  }
  return { terms, reduce: polynomial.reduce, complete: gcd === 1 && polynomial.collected && ![...polynomial.terms.keys()].every(term => term.includes("x")) };
}

interface FactoredProduct {
  leading: string;
  factors: string[];
  key: string;
  complete: boolean;
}

/** Compare primitive factors, including their multiplicity. An expanded
 * polynomial of the same value is unfinished when the key asks for factors. */
function factoredProduct(text: string): FactoredProduct | null {
  if (text.length > 256 || /\d\s+\d/.test(text)) return null;
  const compact = text.trim().replace(/[−–]/g, "-").replace(/²/g, "^2").replace(/³/g, "^3").replace(/\s+/g, "");
  const prefix = /^([+-]?)([1-9]\d*)?((?:[a-z](?:\^[1-9]\d?)?)*)/.exec(compact)!;
  const [, sign, coefficient, monomial] = prefix;
  const leading = prefix[0];
  const magnitude = BigInt(coefficient ?? 1);
  let negative = sign === "-", complete = true;
  const factors: string[] = [], normalized: string[] = [];
  let position = leading.length;
  while (position < compact.length) {
    if (position > 0 && /[×·*]/.test(compact[position])) position++;
    const group = /^\(([^()]+)\)(?:\^([2-9]))?/.exec(compact.slice(position));
    if (!group) return null;
    position += group[0].length;
    const polynomial = readPolynomial(group[1]);
    if (!polynomial) return null;
    const terms = [...polynomial.terms].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    const powers = Number(group[2] ?? 1);
    const coefficients = terms.map(([, fraction]) => fraction.split("/").map(Number));
    const common = coefficients.reduce((gcd, [top]) => greatestCommonDivisor(top, gcd), 0);
    const letters = terms.map(([letters]) => letters.replace(/\d/g, ""));
    const hasCommonLetter = [...letters[0]].some(letter => letters.every(term => term.includes(letter)));
    const flipped = coefficients[0][0] < 0;
    if (flipped && powers % 2 === 1) negative = !negative;
    if (coefficients.some(([, bottom]) => bottom !== 1)) return null;
    complete &&= polynomial.collected && !polynomial.reduce && terms.length >= 2 && common === 1 && !hasCommonLetter;
    factors.push(group[0]);
    const key = JSON.stringify(terms.map(([name], i) => [name, coefficients[i][0] * (flipped ? -1 : 1)]));
    for (let i = 0; i < powers; i++) normalized.push(key);
  }
  if (normalized.length < 2 && (normalized.length === 0 || (!monomial && magnitude === BigInt(1)))) return null;
  const prefixTerms = monomial ? readPolynomial(monomial) : null;
  if (prefixTerms && (!prefixTerms.collected || prefixTerms.terms.size !== 1)) return null;
  const prefixKey = prefixTerms?.terms.keys().next().value ?? "";
  return { leading, factors, complete, key: JSON.stringify([String(negative ? -magnitude : magnitude), prefixKey, normalized.sort()]) };
}

export function validExpression(value: string): boolean {
  return validPolynomial(value) || factorization(value)?.complete === true || factoredProduct(value)?.complete === true;
}

export function matchExpression(text: string, expected: string) {
  const key = factorization(expected);
  if (key) {
    const actual = factorization(text);
    if (!actual) return readPolynomial(text) ? { value: text.trim(), right: false } : null;
    const right = actual.complete && actual.terms.size === key.terms.size && [...key.terms].every(([term, coefficient]) => actual.terms.get(term) === coefficient);
    return { value: text.trim(), right, ...(right && actual.reduce ? { note: "reduce" as const } : {}) };
  }
  const product = factoredProduct(expected);
  if (!product) return matchPolynomial(text, expected);
  const actual = factoredProduct(text);
  if (!actual && !readPolynomial(text)) return null;
  return { value: text.trim(), right: Boolean(product.complete && actual?.complete && actual.key === product.key) };
}

/** Representative alternatives for the stored key. The reader checks all term and factor orders. */
export function expressionForms(value: string): string[] {
  const factored = canonicalFactor.exec(value);
  if (factored) return [value, `${factored[2]} × ${factored[1]}`];
  const product = factoredProduct(value);
  if (product && product.factors.length > 1) {
    const reversed = product.leading + [...product.factors].reverse().join("");
    return reversed === value ? [value] : [value, reversed];
  }
  const terms = value.replace(/\s+/g, "").match(/[+-]?[^+-]+/g);
  if (!terms || terms.length < 2 || value.includes("(")) return [value];
  const reversed = terms.map(term => /^[+-]/.test(term) ? term : "+" + term).reverse().join("").replace(/^\+/, "");
  return reversed !== value && matchPolynomial(reversed, value)?.right ? [value, reversed] : [value];
}
