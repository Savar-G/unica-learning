import { compoundInequality } from "./interval-answer";
import { greatestCommonDivisor } from "./contract";
// Exact written answers used by upper-level algebra. Restrict each reader to
// the notation it can interpret unambiguously.
const normalized = (text: string) => text.trim().replace(/[−–]/g, "-");
const integer = (text: string) => /^[+-]?\d{1,9}$/.test(text) ? Number(text) : null;

export function complexValue(raw: string): string | null {
  const text = normalized(raw);
  if (/\d\s+\d/.test(text)) return null;
  const compact = text.replace(/\s/g, "");
  const terms = compact.match(/[+-]?(?:\d+i?|i)/g);
  if (!terms || terms.join("") !== compact || terms.length > 2 || (terms.length > 1 && !/^[+-]/.test(terms[1]))) return null;
  let real: number | null = null, imaginary: number | null = null;
  for (const term of terms) {
    if (term.endsWith("i")) {
      if (imaginary !== null) return null;
      const coefficient = term.slice(0, -1);
      imaginary = ["", "+"].includes(coefficient) ? 1 : coefficient === "-" ? -1 : integer(coefficient);
      if (imaginary === null) return null;
    } else {
      if (real !== null || (real = integer(term)) === null) return null;
    }
  }
  const a = real ?? 0, b = imaginary ?? 0;
  if (!b) return String(a);
  const size = Math.abs(b) === 1 ? "i" : `${Math.abs(b)}i`;
  return (a ? String(a) : "") + (b < 0 ? "-" : a ? "+" : "") + size;
}

export function quadraticSolutions(raw: string): { value: string; reduce: boolean } | null {
  const text = normalized(raw).replace(/⁄/g, "/");
  const paired = /^(?:([+-]?\d{1,8})\s*)?(?:±|\+\/-)\s*(\d{1,8})$/.exec(text.replace(/^x\s*=\s*/, ""));
  const symmetric = /^(?:±|\+\/-)\s*(\d{1,9}\s*\/\s*[1-9]\d{0,8})$/.exec(text.replace(/^x\s*=\s*/, ""));
  const terms = paired ? [String(Number(paired[1] ?? 0) - Number(paired[2])), String(Number(paired[1] ?? 0) + Number(paired[2]))]
    : symmetric ? ["-" + symmetric[1], symmetric[1]] : text.split(/\s*(?:,|\bor\b)\s*/);
  if (terms.length > 2) return null;
  const roots = [];
  let reduce = false;
  for (const term of terms) {
    const match = /^(?:x\s*=\s*)?([+-]?\d{1,9})(?:\s*[⁄/]\s*([1-9]\d{0,8}))?$/.exec(term);
    if (!match) return null;
    const n = Number(match[1]), d = Number(match[2] ?? 1), gcd = greatestCommonDivisor(n,d);
    reduce ||= gcd > 1;
    roots.push({ n: n/gcd, d: d/gcd });
  }
  roots.sort((a,b) => {
    const difference = BigInt(a.n)*BigInt(b.d) - BigInt(b.n)*BigInt(a.d);
    return difference < 0 ? -1 : Number(difference > 0);
  });
  const values = roots.map(({ n, d }) => d === 1 ? String(n) : `${n}/${d}`);
  return values.length === 2 && values[0] === values[1] ? null : { value: values.join(", "), reduce };
}

const reverse: Record<string, string> = { "<": ">", "<=": ">=", ">": "<", ">=": "<=" };
const BOUND = "([+-]?)(?:(\\d{1,9})\\s+)?(\\d{1,9})(?:\\s*/\\s*([1-9]\\d{0,5}))?";
interface Bound { sign: string; whole: string | undefined; top: string; bottom: string | undefined }
/** One comparison with one endpoint, as written: the comparison read with x first, and the endpoint's parts. */
function singleInequality(raw: string): { relation: string; bound: Bound } | null {
  const text = normalized(raw).replace(/≤/g, "<=").replace(/≥/g, ">=").replace(/[⁄∕]/g, "/");
  const right = new RegExp(`^x\\s*(<=|>=|<|>)\\s*${BOUND}$`).exec(text);
  const left = new RegExp(`^${BOUND}\\s*(<=|>=|<|>)\\s*x$`).exec(text);
  const found = right ? { relation: right[1], bound: right.slice(2, 6) } : left ? { relation: reverse[left[5]], bound: left.slice(1, 5) } : null;
  if (!found) return null;
  const [sign, whole, top, bottom] = found.bound;
  return whole !== undefined && bottom === undefined ? null : { relation: found.relation, bound: { sign, whole, top, bottom } };
}
/** The canonical text of an endpoint: a whole number, or a fraction in lowest terms (an improper one stays improper). */
function boundText({ sign, whole, top, bottom }: Bound): string {
  const d = Number(bottom ?? 1);
  const n = (sign === "-" ? -1 : 1) * (Number(whole ?? 0) * d + Number(top));
  const common = greatestCommonDivisor(Math.abs(n), d) || 1;
  const [reducedTop, reducedBottom] = [n / common, d / common];
  return reducedBottom === 1 ? String(reducedTop + 0) : `${reducedTop}/${reducedBottom}`;
}
export function inequalityValue(raw: string): string | null {
  const single = singleInequality(raw);
  return single ? `x${single.relation}${boundText(single.bound)}` : compoundInequality(normalized(raw).replace(/≤/g, "<=").replace(/≥/g, ">=").replace(/[⁄∕]/g, "/"));
}
/**
 * Why a right endpoint is not in the form of the key: "whole" (a fraction where a whole number was expected), "mixed"
 * (a mixed number where an improper fraction was expected) or "reduce" (not in lowest terms). A whole number keeps no note.
 */
export function inequalityNote(raw: string, key: string): "reduce" | "mixed" | "whole" | null {
  const written = singleInequality(raw), expected = singleInequality(key);
  if (!written || !expected || written.bound.bottom === undefined) return null;
  const { whole, top, bottom } = written.bound;
  if (expected.bound.bottom === undefined) return "whole";
  if (whole !== undefined) return "mixed";
  return greatestCommonDivisor(Number(top), Number(bottom)) > 1 ? "reduce" : null;
}

interface Radical { coefficient: number; radicand: number; denominator: number }
function radical(raw: string): Radical | null {
  const text = normalized(raw);
  const rational = /^([+-]?\d{1,9})(?:\s*\/\s*([1-9]\d{0,5}))?$/.exec(text);
  if (rational) return { coefficient: Number(rational[1]), radicand: 1, denominator: Number(rational[2] ?? 1) };
  const m = /^([+-]?\d{0,6})\s*(?:√\s*(\d{1,6})|sqrt\((\d{1,6})\))(?:\s*\/\s*([1-9]\d{0,5}))?$/.exec(text);
  if (!m) return null;
  return { coefficient: m[1] === "-" ? -1 : Number(m[1].replace(/^\+$/, "") || 1), radicand: Number(m[2] ?? m[3]), denominator: Number(m[4] ?? 1) };
}
function radicalText({ coefficient, radicand, denominator }: Radical): string {
  for (let n = 2; n*n <= radicand; n++) {
    while (radicand % (n*n) === 0) {
      radicand /= n*n;
      coefficient *= n;
    }
  }
  let a = Math.abs(coefficient), b = denominator;
  while (b) [a, b] = [b, a % b];
  coefficient /= a;
  denominator /= a;
  if (!radicand || !coefficient) return "0";
  const term = radicand === 1 ? String(coefficient) : (coefficient === -1 ? "-" : coefficient === 1 ? "" : String(coefficient)) + `sqrt(${radicand})`;
  return denominator === 1 ? term : `${term}/${denominator}`;
}
export function validRadical(value: string): boolean {
  const read = radical(value);
  return read !== null && radicalText(read) === value;
}
export function matchRadical(raw: string, expected: string, simplestRequired: boolean) {
  const r = radical(raw);
  if (!r) return null;
  const value = radicalText(r), key = radical(expected);
  if (!key || value !== expected) return { value: raw.trim(), right: false };
  const finished = r.coefficient === key.coefficient && r.radicand === key.radicand && r.denominator === key.denominator;
  return { value: raw.trim(), right: finished || !simplestRequired, ...(!finished && !simplestRequired && { note: "simplify" as const }) };
}
