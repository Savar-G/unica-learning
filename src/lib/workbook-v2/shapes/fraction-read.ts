// The second computation of the fraction and decimal shapes: it reads a printed expression and works out its exact value
// with whole numbers of any size. It shares no code with the arithmetic that makes the questions (fraction.ts).

/** An exact value: top over bottom, in lowest terms, with a bottom of 1 or more. */
export interface Exact { top: bigint; bottom: bigint }

const ZERO = BigInt(0), ONE = BigInt(1), TEN = BigInt(10);
const abs = (n: bigint): bigint => (n < ZERO ? -n : n);
function divisor(a: bigint, b: bigint): bigint {
  let [x, y] = [abs(a), abs(b)];
  while (y !== ZERO) [x, y] = [y, x % y];
  return x;
}
function exact(top: bigint, bottom: bigint): Exact | null {
  if (bottom === ZERO) return null;
  const sign = bottom < ZERO ? -ONE : ONE;
  const common = divisor(top, bottom) || ONE;
  return { top: (sign * top) / common, bottom: (sign * bottom) / common };
}

/**
 * One printed number: a mixed number (2 3/4, one space), a fraction (3/4), a decimal (0.75) or a whole number, with no
 * zero in front. The fraction slash of print and the minus sign of print read as / and -.
 */
const TOKEN = /\s*(?:([1-9]\d*) (0|[1-9]\d*)\/([1-9]\d*)|(0|[1-9]\d*)\/([1-9]\d*)|((?:0|[1-9]\d*)(?:\.\d+)?)|((?:[-+×÷()]|\^[23])))/y;

type Token = Exact | string;

function tokens(text: string): Token[] | null {
  const line = text.replace(/⁄/g, "/").replace(/[−–]/g, "-").trim();
  const found: Token[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < line.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(line);
    if (!m || TOKEN.lastIndex === at) return null;
    const [, whole, top, bottom, alone, under, number, sign] = m;
    if (sign !== undefined) found.push(sign);
    else if (whole !== undefined) found.push(exact(BigInt(whole) * BigInt(bottom) + BigInt(top), BigInt(bottom))!);
    else if (alone !== undefined) found.push(exact(BigInt(alone), BigInt(under))!);
    else {
      const [integer, decimals = ""] = number.split(".");
      found.push(exact(BigInt(integer + decimals), TEN ** BigInt(decimals.length))!);
    }
  }
  return found;
}

const safeInteger = (value: bigint): boolean => Number.isSafeInteger(Number(value));

function result(top: bigint, bottom: bigint, bounded: boolean): Exact | null {
  return bounded && (!safeInteger(top) || !safeInteger(bottom)) ? null : exact(top, bottom);
}

function apply(a: Exact, sign: string, b: Exact, bounded: boolean): Exact | null {
  if (sign === "+" || sign === "-") {
    const left = a.top * b.bottom;
    const right = b.top * a.bottom;
    if (bounded && (!safeInteger(left) || !safeInteger(right))) return null;
    return result(sign === "+" ? left + right : left - right, a.bottom * b.bottom, bounded);
  }
  if (sign === "×") return result(a.top * b.top, a.bottom * b.bottom, bounded);
  return result(a.top * b.bottom, a.bottom * b.top, bounded);
}

/**
 * The exact value of a printed expression of numbers, + - × ÷ and round brackets: first what is in brackets and the minus
 * sign in front of a number or a bracket, then × and ÷, then + and -, each from the left. Null for anything else, a sign with nothing on one side, or a division by 0.
 */
export function valueOf(text: string, powers = false, onOperation?: (left: Exact, sign: string, right: Exact, value: Exact) => void): Exact | null {
  const found = tokens(powers ? text.replace(/\) *\(/g, ") × (") : text);
  if (!found || found.length === 0) return null;
  const list: Token[] = found;
  let at = 0;
  const next = (): Token | undefined => list[at];
  function factor(): Exact | null {
    const token = list[at++];
    // A minus sign where a number stands makes the opposite of what follows it: -3, -(3 + 5).
    if (token === "-") {
      const inside = factor();
      return inside && exact(-inside.top, inside.bottom);
    }
    let base: Exact | null;
    if (token === "(") {
      base = sum();
      if (list[at++] !== ")") return null;
    } else {
      base = typeof token === "object" ? token : null;
    }
    if (!base || !powers || (next() !== "^2" && next() !== "^3")) return base;
    const exponent = BigInt(list[at++] === "^2" ? 2 : 3);
    return result(base.top ** exponent, base.bottom ** exponent, true);
  }
  function product(): Exact | null {
    let value = factor();
    while (value && (next() === "×" || next() === "÷")) {
      const sign = list[at++] as string;
      const right = factor();
      const applied = right && apply(value, sign, right, powers);
      if (right && applied) onOperation?.(value, sign, right, applied);
      value = applied;
    }
    return value;
  }
  function sum(): Exact | null {
    let value = product();
    while (value && (next() === "+" || next() === "-")) {
      const sign = list[at++] as string;
      const right = product();
      const applied = right && apply(value, sign, right, powers);
      if (right && applied) onOperation?.(value, sign, right, applied);
      value = applied;
    }
    return value;
  }
  const value = sum();
  return value && at === list.length ? value : null;
}

/** The simplest form of a value of 0 or more: 3, 3/4 or 2 1/3. Null below 0. */
export function simplestOf({ top, bottom }: Exact): string | null {
  if (top < ZERO) return null;
  const [whole, rest] = [top / bottom, top % bottom];
  if (rest === ZERO) return String(whole);
  return whole === ZERO ? `${rest}/${bottom}` : `${whole} ${rest}/${bottom}`;
}

/** The same terminating precision as the generated decimal key, using exact integers. */
export function exactDecimal(value: Exact): string | null {
  if (value.top < BigInt(0)) return null;
  const scale = BigInt(1000000);
  if (scale % value.bottom !== BigInt(0)) return null;
  const digits = String(value.top * scale / value.bottom).padStart(7, "0");
  return (digits.slice(0, -6) + "." + digits.slice(-6)).replace(/0+$/, "").replace(/\.$/, "");
}

/** The value as a fraction in lowest terms with its top over its bottom: 11/4. */
export const improperOf = ({ top, bottom }: Exact): string => `${top}/${bottom}`;

/** Whether two values are the same. */
export const isSame = (a: Exact, b: Exact): boolean => a.top === b.top && a.bottom === b.bottom;

/** The expression of a printed row that ends in "=" and one answer area, or null. */
export function expressionOf(rows: readonly string[]): string | null {
  const [row, ...more] = rows;
  const found = /^(.+)=□$/.exec(row ?? "");
  return found && more.length === 0 ? found[1] : null;
}
