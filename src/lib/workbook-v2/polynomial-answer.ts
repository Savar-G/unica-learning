// A collected polynomial with rational coefficients. Compare monomials exactly, and keep
// form errors separate from value: a repeated like term still needs collecting.
import { greatestCommonDivisor } from "./contract";
import { normalizeMonomialPowers, readRationalMonomial } from "./rational-monomial";

// A decimal coefficient such as 0.5 is read as its exact reduced fraction. It is an equivalent answer, never a
// stored key form, and never part of a factorization. Its digits are bounded so the fraction stays a safe integer.
interface Polynomial { terms: Map<string, string>; collected: boolean; reduce: boolean; decimal: boolean }
const MAX_DECIMAL_DIGITS = 15;

function commonDenominator(text: string): Polynomial | null {
  const quotient = /^([+-]?)\s*\(([^()]+)\)\s*\/\s*([1-9]\d*)$/.exec(text);
  if (!quotient) return null;
  const [, sign, written, divisor] = quotient;
  const denominator = Number(divisor);
  const numerator = readPolynomial(written);
  if (!numerator || numerator.decimal || !Number.isSafeInteger(denominator)) return null;
  const terms = new Map<string, string>();
  let common = denominator;
  for (const [term, coefficient] of numerator.terms) {
    const [top, bottom] = coefficient.split("/").map(Number);
    if (bottom !== 1) return null;
    common = greatestCommonDivisor(common, top);
    const reduce = greatestCommonDivisor(top, denominator);
    terms.set(term, `${(sign === "-" ? -top : top) / reduce}/${denominator / reduce}`);
  }
  return { terms, collected: numerator.collected, reduce: numerator.reduce || common > 1, decimal: false };
}

function readPolynomial(written: string): Polynomial | null {
  const raw = normalizeMonomialPowers(written);
  if (raw.length > 256) return null;
  const superscripts: Record<string, string> = { "²": "^2", "³": "^3", "⁴": "^4", "⁵": "^5", "⁶": "^6" };
  const text = raw.trim().replace(/[−–]/g, "-").replace(/⁄/g, "/").replace(/[²³⁴⁵⁶]/g, digit => superscripts[digit])
    // A bracketed rational coefficient such as (-3/5)x^2 is the same as -3/5x^2.
    .replace(/(^|[+-])\s*\(([+-]?)(\d+\/\d+)\)(?=\s*[a-z])/g, (_, lead: string, inner: string, ratio: string) =>
      ((lead === "-") !== (inner === "-") ? "-" : lead ? "+" : "") + ratio);
  // Spaces can surround operations. A space must never join two digits, or a digit and a decimal point, into a number.
  if (/[\d.]\s+[\d.]/.test(text)) return null;
  if (text.includes("(")) return commonDenominator(text);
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
  const token = /([+-]?)(?:(\d+(?:\.\d+)?|\.\d+)(?:\/(\d+))?)?((?:[a-z](?:\^[1-9]\d?)?)*)(?:\/(\d+))?/gy;
  const terms = new Map<string, string>();
  let collected = true, reduce = false, decimal = false;
  while (token.lastIndex < compact.length) {
    const start = token.lastIndex;
    const match = token.exec(compact);
    if (!match || (!match[2] && !match[4]) || (start > 0 && !match[1])) return null;
    // A numeric denominator can follow the coefficient or the entire monomial.
    if (match[5] && (!match[4] || match[3])) return null;
    const point = match[2]?.indexOf(".") ?? -1;
    // A decimal coefficient takes no fraction bar: 0.5/2x is not a finished coefficient.
    if (point >= 0 && (match[3] || match[5])) return null;
    const places = point >= 0 ? match[2].length - point - 1 : 0;
    const digits = point >= 0 ? match[2].replace(".", "") : match[2];
    if (point >= 0 && (places > MAX_DECIMAL_DIGITS || digits.replace(/^0+/, "").length > MAX_DECIMAL_DIGITS)) return null;
    const numerator = Number(digits ?? 1), denominator = point >= 0 ? 10 ** places : Number(match[3] ?? match[5] ?? 1);
    if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator === 0) return null;
    const divisor = greatestCommonDivisor(numerator, denominator);
    // Reducing the fraction a decimal stands for is not a reduction the child left undone.
    if (point >= 0) decimal = true;
    else reduce ||= divisor > 1;
    const powers = new Map<string, number>();
    for (const [, letter, exponent] of match[4].matchAll(/([a-z])(?:\^([1-9]\d?))?/g)) {
      if (powers.has(letter)) collected = false;
      powers.set(letter, (powers.get(letter) ?? 0) + Number(exponent ?? 1));
    }
    const key = [...powers.keys()].sort().map(letter => letter + powers.get(letter)).join("");
    if (terms.has(key) || (numerator === 0 && compact !== "0")) collected = false;
    terms.set(key, String((match[1] === "-" ? -1 : 1) * numerator / divisor) + "/" + denominator / divisor);
  }
  return { terms, collected, reduce, decimal };
}

export function validPolynomial(value: string): boolean {
  const polynomial = readPolynomial(value);
  return Boolean(polynomial?.collected && !polynomial.reduce && !polynomial.decimal);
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
// A trailing sign belongs to a factor only after an explicit times sign.
const rightFactor = new RegExp(String.raw`^\(([^()]+)\)\s*(?:[×·*]\s*|(?![+-]))${outerFactor}$`);
const canonicalFactor = new RegExp(String.raw`^${outerFactor}(\([^()]+\))$`);

function factorization(text: string) {
  const raw = normalizeMonomialPowers(text.trim()).replace(/[−–]/g, "-");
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
  return { terms, reduce: polynomial.reduce, complete: gcd === 1 && polynomial.collected && !polynomial.decimal && ![...polynomial.terms.keys()].every(term => term.includes("x")) };
}

type IntegerTerms = [monomial: string, coefficient: number][];

interface FactoredProduct {
  leading: string;
  factors: string[];
  key: string;
  complete: boolean;
  collected: boolean;
  coefficient: bigint;
  monomialPowers: Map<string, number>;
  groups: IntegerTerms[];
  reduce: boolean;
}

/** Compare primitive factors, including their multiplicity. An expanded
 * polynomial of the same value is unfinished when the key asks for factors. */
function factoredProduct(text: string): FactoredProduct | null {
  if (text.length > 256 || /\d\s+\d/.test(text)) return null;
  const compact = normalizeMonomialPowers(text.trim()).replace(/[−–]/g, "-").replaceAll("⁄", "/").replace(/\s+/g, "");
  const sign = /^[+-]/.exec(compact)?.[0] ?? "";
  let coefficient = BigInt(sign === "-" ? -1 : 1);
  let complete = true, collected = true, reduce = false, previousWasGroup = false, leading = sign;
  const monomialPowers = new Map<string, number>();
  const factors: string[] = [], groups: IntegerTerms[] = [];
  const bareMonomial = /(?:([1-9]\d*)(?:\/([1-9]\d*))?)?((?:[a-z](?:\^[1-9]\d?)?)*)/y;
  let position = sign.length;
  while (position < compact.length) {
    const first = position === sign.length;
    const explicitProduct = !first && /[×·*]/.test(compact[position]);
    if (explicitProduct) position++;
    // A sign after an explicit multiplication belongs to the next factor.
    const factorSign = explicitProduct && /[+-]/.test(compact[position] ?? "") ? compact[position++] : "";
    if (factorSign === "-") coefficient = -coefficient;
    const group = /^\(([^()]+)\)(?:\^([2-9])(?!\d))?/.exec(compact.slice(position));
    if (!group) {
      if (!first && !previousWasGroup && !explicitProduct) return null;
      bareMonomial.lastIndex = position;
      const bare = bareMonomial.exec(compact);
      if (!bare || !bare[0]) return null;
      const [, numerator = "1", denominator = "1", letters] = bare;
      const top = BigInt(numerator), bottom = BigInt(denominator);
      if (top % bottom !== BigInt(0)) return null;
      const monomial = letters ? readPolynomial(letters) : null;
      if (monomial && !monomial.collected) return null;
      coefficient *= top / bottom;
      reduce ||= bare[2] !== undefined;
      for (const key of monomial?.terms.keys() ?? []) addMonomialPowers(monomialPowers, key, 1);
      if (first) leading += bare[0];
      else factors.push(factorSign + bare[0]);
      position = bareMonomial.lastIndex;
      previousWasGroup = false;
      continue;
    }
    position += group[0].length;
    previousWasGroup = true;
    factors.push(factorSign + group[0]);
    const polynomial = readPolynomial(group[1]);
    if (!polynomial) return null;
    const terms = [...polynomial.terms].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    const powers = Number(group[2] ?? 1);
    const coefficients = terms.map(([, fraction]) => fraction.split("/").map(Number));
    if (coefficients.some(([, bottom]) => bottom !== 1)) return null;
    // An unreduced fraction can still name the integer coefficient of a primitive factor.
    reduce ||= polynomial.reduce;
    if (terms.length === 1) {
      const top = coefficients[0][0];
      if (!top || !polynomial.collected || polynomial.decimal) return null;
      coefficient *= BigInt(top) ** BigInt(powers);
      addMonomialPowers(monomialPowers, terms[0][0], powers);
      continue;
    }
    const common = coefficients.reduce((gcd, [top]) => greatestCommonDivisor(top, gcd), 0);
    const letters = terms.map(([letters]) => letters.replace(/\d/g, ""));
    const hasCommonLetter = [...letters[0]].some(letter => letters.every(term => term.includes(letter)));
    const flipped = coefficients[0][0] < 0;
    if (flipped && powers % 2 === 1) coefficient = -coefficient;
    collected &&= polynomial.collected && !polynomial.decimal;
    complete &&= collected && common === 1 && !hasCommonLetter;
    const groupTerms: IntegerTerms = terms.map(([name], i) => [name, coefficients[i][0] * (flipped ? -1 : 1)]);
    for (let i = 0; i < powers; i++) groups.push(groupTerms);
  }
  if (groups.length === 0 || (groups.length === 1 && monomialPowers.size === 0 && (coefficient === BigInt(1) || coefficient === BigInt(-1)))) return null;
  return {
    leading,
    factors,
    complete,
    collected,
    reduce,
    coefficient,
    monomialPowers,
    groups,
    key: JSON.stringify([String(coefficient), [...monomialPowers].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0), groups.map(terms => JSON.stringify(terms)).sort()]),
  };
}

function addMonomialPowers(powers: Map<string, number>, monomial: string, multiplicity: number) {
  for (const [, letter, exponent] of monomial.matchAll(/([a-z])(\d+)/g)) {
    powers.set(letter, (powers.get(letter) ?? 0) + Number(exponent) * multiplicity);
  }
}

const monomialName = (powers: Map<string, number>) =>
  [...powers.keys()].sort().map(letter => letter + powers.get(letter)).join("");

const degreeOf = (monomial: string) =>
  [...monomial.matchAll(/\d+/g)].reduce((sum, [power]) => sum + Number(power), 0);

/** Reduction can end in a product. Compare it exactly with the collected integer key. */
export function matchesFactoredPolynomial(text: string, expected: string): boolean {
  const product = factoredProduct(text);
  const key = readPolynomial(expected);
  if (!product?.collected || product.reduce || !key) return false;

  const leading = monomialName(product.monomialPowers);
  const degree = product.groups.reduce(
    (sum, group) => sum + Math.max(...group.map(([term]) => degreeOf(term))), degreeOf(leading),
  );
  // Nonzero polynomial factors add their degrees. Reject oversized products before distributing.
  if (degree !== Math.max(...[...key.terms.keys()].map(degreeOf))) return false;

  let terms = new Map([[leading, product.coefficient]]);
  for (const group of product.groups) {
    const expanded = new Map<string, bigint>();
    for (const [left, a] of terms) {
      for (const [right, b] of group) {
        const powers = new Map<string, number>();
        addMonomialPowers(powers, left, 1);
        addMonomialPowers(powers, right, 1);
        const term = monomialName(powers);
        const value = (expanded.get(term) ?? BigInt(0)) + a * BigInt(b);
        if (value === BigInt(0)) expanded.delete(term);
        else expanded.set(term, value);
      }
    }
    terms = expanded;
  }
  return terms.size === key.terms.size && [...terms].every(([term, value]) => key.terms.get(term) === String(value) + "/1");
}

function isSquare(value: bigint): boolean {
  if (value < BigInt(0)) return false;
  if (value < BigInt(2)) return true;
  let root = BigInt(1) << BigInt(Math.ceil(value.toString(2).length / 2));
  for (let next = (root + value / root) / BigInt(2); next < root; next = (root + value / root) / BigInt(2)) {
    root = next;
  }
  return root * root === value;
}

/** Placement keys use primitive linear factors or irreducible univariate quadratics over the integers. */
function placementFactor(factor: string): boolean {
  const bracket = /^[+-]?\(([^()]+)\)/.exec(factor);
  if (!bracket) return true;
  const terms = readPolynomial(bracket[1])?.terms;
  if (!terms) return false;
  const monomials = [...terms.keys()];
  if (monomials.every(term => term === "" || /^[a-z]1$/.test(term))) return true;
  const square = monomials.find(term => /^[a-z]2$/.test(term));
  if (!square || monomials.some(term => term !== "" && term !== square && term !== `${square[0]}1`)) return false;
  const co = (term: string) => BigInt(terms.get(term)?.split("/")[0] ?? "0");
  const linear = co(`${square[0]}1`);
  return !isSquare(linear * linear - BigInt(4) * co(square) * co(""));
}

export function validFactoredProduct(value: string): boolean {
  const product = factoredProduct(value);
  return product?.complete === true && !product.reduce && product.factors.every(placementFactor);
}

export function validExpression(value: string): boolean {
  const quotient = readRationalMonomial(value);
  if (validPolynomial(value) || factorization(value)?.complete === true || (quotient?.complete === true && !quotient.reduce)) return true;
  const product = factoredProduct(value);
  return product?.complete === true && !product.reduce;
}

export function matchExpression(text: string, expected: string) {
  const quotient = readRationalMonomial(expected);
  if (quotient) {
    const actual = readRationalMonomial(text);
    if (!actual && !readPolynomial(text)) return null;
    const right = actual?.complete === true && actual.value === quotient.value;
    return { value: text.trim(), right, ...(right && actual.reduce ? { note: "reduce" as const } : {}) };
  }
  const key = factorization(expected);
  if (key) {
    const actual = factorization(text);
    if (actual) {
      const right = actual.complete && actual.terms.size === key.terms.size && [...key.terms].every(([term, coefficient]) => actual.terms.get(term) === coefficient);
      return { value: text.trim(), right, ...(right && actual.reduce ? { note: "reduce" as const } : {}) };
    }
  }
  const product = factoredProduct(expected);
  if (!product) return key && readPolynomial(text) ? { value: text.trim(), right: false } : matchPolynomial(text, expected);
  const actual = factoredProduct(text);
  if (!actual && !readPolynomial(text)) return null;
  const right = product.complete && actual?.complete === true && actual.key === product.key;
  return { value: text.trim(), right, ...(right && actual.reduce ? { note: "reduce" as const } : {}) };
}

/** Representative alternatives for the stored key. The reader checks all term and factor orders. */
export function expressionForms(value: string): string[] {
  const factored = canonicalFactor.exec(value);
  if (factored) return [value, `${factored[2]} × ${factored[1]}`];
  const product = factoredProduct(value);
  if (product && product.factors.length > 1 && product.factors.every(factor => factor.startsWith("("))) {
    const reversed = product.leading + [...product.factors].reverse().join("");
    return reversed === value ? [value] : [value, reversed];
  }
  const terms = value.replace(/\s+/g, "").match(/[+-]?[^+-]+/g);
  if (!terms || terms.length < 2 || value.includes("(")) return [value];
  const reversed = terms.map(term => /^[+-]/.test(term) ? term : "+" + term).reverse().join("").replace(/^\+/, "");
  return reversed !== value && matchPolynomial(reversed, value)?.right ? [value, reversed] : [value];
}
