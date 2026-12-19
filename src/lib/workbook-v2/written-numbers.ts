const GROUPED = /^([+-]?)([1-9]\d{0,2})((?:,\d{3})+|(?: \d{3})+)$/;

// External (IEEE 754): JS Number silently rounds integers past Number.MAX_SAFE_INTEGER and long decimals, so verify exact digit round-trip.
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

export function exactAmount(text: string, unit: string): number | null {
  const bare = exactNumber(text, true);
  if (bare !== null) return bare;
  const tail = text.slice(text.length - unit.length);
  if (!unit || text.length <= unit.length || tail.toLowerCase() !== unit.toLowerCase()) return null;
  const number = text.slice(0, text.length - unit.length);
  return exactNumber(number.endsWith(" ") ? number.slice(0, -1) : number, true);
}

export interface WrittenFraction {
  text: string;
  whole: number | null;
  fraction: { top: number; bottom: number } | null;
  value: { top: number; bottom: number };
}

const WRITTEN_FRACTION = /^(?:(0|[1-9]\d*)|(?:([1-9]\d*) )?(0|[1-9]\d*)\/([1-9]\d*))$/;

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

export function greatestCommonDivisor(a: number, b: number): number {
  let [x, y] = [Math.abs(a), Math.abs(b)];
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}
