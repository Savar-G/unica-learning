// The readers of a number, an amount and a fraction as a child writes them: for v1 marking and every v2 answer kind.
// It imports nothing, so that the contract (contract.ts), which exports them, still imports only modules that import nothing.

/**
 * Thousands groups (scan edge sweep, 2026-11-14): "2,520", "2 520" and "12,345,678" are one whole number. The first group
 * has 1 to 3 digits with no leading zero, every later group exactly 3, and one kind of separator (one comma or one
 * space) throughout. A decimal point never mixes with groups, so "1,5", "1,234.5", "12 13", "1,23" and "12 or 13" stay
 * unread and go to our team.
 */
const GROUPED = /^([+-]?)([1-9]\d{0,2})((?:,\d{3})+|(?: \d{3})+)$/;

/**
 * The one reader of a written number, for v1 marking and every v2 answer kind. Never let floating-point rounding turn a
 * different written number into the key: a number past the safe integer limit, or one whose digits do not survive, is null.
 * The caller keeps the raw text.
 */
export function exactNumber(text: string, wholeOnly: boolean): number | null {
  const grouped = text.match(GROUPED);
  if (grouped && wholeOnly && grouped[1]) return null;
  if (grouped) text = `${grouped[1]}${grouped[2]}${grouped[3].replace(/[, ]/g, "")}`;
  if (!(wholeOnly ? /^\d+$/ : /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/).test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return null;
  const normalize = (raw: string) => {
    const [integer, fraction = ""] = raw.replace(/^[+-]/, "").split(".");
    const digits = `${(integer || "0").replace(/^0+(?=\d)/, "")}${fraction.replace(/0+$/, "") ? `.${fraction.replace(/0+$/, "")}` : ""}`;
    return `${raw.startsWith("-") && digits !== "0" ? "-" : ""}${digits}`;
  };
  return normalize(text) === normalize(String(value)) ? value : null;
}

/**
 * A written amount: a whole number with the printed unit, or with no unit (24 muffins, 24muffins, 24 Muffins, 24). A valid
 * bare number is read first, so a unit is never cut out of a number. The case of the unit does not count, and one space or
 * none stands before it. Any other word, or a second space, is null.
 */
export function exactAmount(text: string, unit: string): number | null {
  const bare = exactNumber(text, true);
  if (bare !== null) return bare;
  const tail = text.slice(text.length - unit.length);
  if (!unit || text.length <= unit.length || tail.toLowerCase() !== unit.toLowerCase()) return null;
  const number = text.slice(0, text.length - unit.length);
  return exactNumber(number.endsWith(" ") ? number.slice(0, -1) : number, true);
}

/** A fraction as a child writes it: a whole number, a fraction, or a whole number and a fraction. Its value is `top/bottom` of the whole. */
export interface WrittenFraction {
  /** The written form with one space after the whole number, and none around the bar: 2 3/4, 6/8, 3. */
  text: string;
  whole: number | null;
  fraction: { top: number; bottom: number } | null;
  /** The value in lowest terms, with a bottom of 1 or more. */
  value: { top: number; bottom: number };
}

const WRITTEN_FRACTION = /^(?:(0|[1-9]\d*)|(?:([1-9]\d*) )?(0|[1-9]\d*)\/([1-9]\d*))$/;

/**
 * The one reader of a written fraction or mixed number. A slash, the fraction slash of print (⁄) and the division slash
 * (∕) are one bar; spaces around the bar do not count, and the whole number stands one or more spaces before the fraction.
 * A sign, a decimal point, a leading zero, a bottom of 0, a whole number of 0 before a fraction and any other word are
 * null, as is a number past the safe integer limit. The fraction may be improper or not in lowest terms: the answer kind
 * decides whether that form is right.
 */
export function writtenFraction(raw: string): WrittenFraction | null {
  const text = raw.trim().replace(/[⁄∕]/g, "/").replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ");
  const found = WRITTEN_FRACTION.exec(text);
  if (!found) return null;
  const [, alone, before, top, bottom] = found;
  const numbers = [alone, before, top, bottom].map((n) => (n === undefined ? null : Number(n)));
  if (numbers.some((n) => n !== null && !Number.isSafeInteger(n))) return null;
  const [whole, , t, b] = numbers;
  if (whole !== null) return { text, whole, fraction: null, value: { top: whole, bottom: 1 } };
  const [w, fractionTop, fractionBottom] = [numbers[1] ?? 0, t!, b!];
  const valueTop = w * fractionBottom + fractionTop;
  if (!Number.isSafeInteger(valueTop)) return null;
  const common = greatestCommonDivisor(valueTop, fractionBottom);
  return { text, whole: numbers[1], fraction: { top: fractionTop, bottom: fractionBottom }, value: { top: valueTop / common, bottom: fractionBottom / common } };
}

/** The greatest common divisor of two whole numbers that are not both 0. */
export function greatestCommonDivisor(a: number, b: number): number {
  let [x, y] = [Math.abs(a), Math.abs(b)];
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}
