import { writtenFraction } from "./written-numbers";
import { divide, fraction, type Fraction } from "./shapes/fraction";
import { difference, readLinearForm } from "./shapes/two-variable-form";

const normalize = (text: string) => text.trim().replace(/[−–]/g, "-").replace(/[⁄∕]/g, "/");
const fractionText = ({ top, bottom }: Fraction): string => bottom === 1 ? String(top) : `${top}/${bottom}`;
function compare(a: Fraction, b: Fraction): number {
  const left = BigInt(a.top) * BigInt(b.bottom), right = BigInt(b.top) * BigInt(a.bottom);
  return Number(left > right) - Number(left < right);
}

function endpoint(raw: string): Fraction | null {
  const [, sign, magnitude] = /^([+-]?)\s*(.+?)\s*$/.exec(raw.trim()) ?? [];
  if (!magnitude) return null;
  const direction = sign === "-" ? -1 : 1;
  const written = writtenFraction(magnitude);
  if (written) return { top: direction * written.value.top, bottom: written.value.bottom };
  const decimal = /^(\d{0,9})\.(\d{1,6})$/.exec(magnitude);
  return decimal ? fraction(direction * Number(decimal[1] + decimal[2]), 10 ** decimal[2].length) : null;
}

function constraint(left: string, sign: string, right: string) {
  const variable = /^[nxy]$/.test(left.trim()) ? left.trim() : right.trim();
  if (!/^[nxy]$/.test(variable)) return null;
  const fromLeft = variable === left.trim();
  const value = endpoint(fromLeft ? right : left);
  return value && { variable, lower: fromLeft === sign.startsWith(">"), value, inclusive: sign.length === 2 };
}

export function level9Range(raw: string): string | null {
  if (raw.length > 120) return null;
  const text = normalize(raw).replace(/≤/g, "<=").replace(/≥/g, ">=");
  if (/^(?:empty set|no solution|∅|\{\s*\})$/i.test(text)) return "empty set";
  const singleton = /^([nxy])\s*=\s*([^<>=]+)$/.exec(text) ?? /^([^<>=]+?)\s*=\s*([nxy])$/.exec(text);
  if (singleton) {
    const [variable, bound] = /^[nxy]$/.test(singleton[1]) ? [singleton[1], singleton[2]] : [singleton[2], singleton[1]];
    const value = endpoint(bound);
    return value && `${variable}=${fractionText(value)}`;
  }
  const chain = /^([^<>=]+)([<>]=?)(\s*[nxy]\s*)([<>]=?)([^<>=]+)$/.exec(text);
  if (chain && chain[2][0] !== chain[4][0]) return null;
  const parts = chain ? [chain.slice(1, 4), chain.slice(3)] : text.split(/\s+and\s+/i).map(
    term => /^([^<>=]+)([<>]=?)([^<>=]+)$/.exec(term)?.slice(1));
  if (parts.length > 2) return null;
  const constraints = parts.map(part => part ? constraint(part[0], part[1], part[2]) : null);
  if (!constraints.every(bound => bound !== null)) return null;
  const variable = constraints[0].variable;
  if (!constraints.every(bound => bound.variable === variable)) return null;
  const [lower, upper] = [true, false].map(direction => constraints.filter(bound => bound.lower === direction)
    .sort((a, b) => {
      const diff = compare(a.value, b.value);
      return diff === 0 ? Number(a.inclusive) - Number(b.inclusive) : (diff > 0) === direction ? -1 : 1;
    })[0]);
  const mark = (inclusive: boolean) => inclusive ? "<=" : "<";
  if (!upper) return `${variable}>${lower.inclusive ? "=" : ""}${fractionText(lower.value)}`;
  if (!lower) return `${variable}${mark(upper.inclusive)}${fractionText(upper.value)}`;
  const diff = compare(lower.value, upper.value);
  if (diff > 0 || (diff === 0 && !(lower.inclusive && upper.inclusive))) return "empty set";
  if (diff === 0) return `${variable}=${fractionText(lower.value)}`;
  return `${fractionText(lower.value)}${mark(lower.inclusive)}${variable}${mark(upper.inclusive)}${fractionText(upper.value)}`;
}

const lineNumber = String.raw`(?:\d+/[1-9]\d?|\d+(?:\.\d{1,3})?)`;
const slopeIntercept = new RegExp(String.raw`^-?(?:${lineNumber}|\([+-]?${lineNumber}\))?x(?:[+-]${lineNumber})?$`);

export function readLevel9Line(raw: string): { value: string; standard: boolean } | null {
  if (raw.length > 115) return null;
  const written = normalize(raw).replace(/(?<=[\d)])\s*[×·*]\s*(?=x\b)/g, "");
  const sides = written.split("=");
  if (sides.length !== 2) return null;
  try {
    const [left, right] = sides.map(readLinearForm);
    if (!left || !right) return null;
    const x = difference(left.x, right.x), y = difference(left.y, right.y);
    const constant = difference(right.constant, left.constant);
    if (x.top === 0 && y.top === 0) return null;
    if (y.top === 0) {
      const value = `x=${fractionText(divide(constant, x))}`;
      const assigned = sides[0].trim() === "x" ? endpoint(sides[1]) : null;
      return { value, standard: assigned !== null };
    }
    const slope = divide({ top: -x.top, bottom: x.bottom }, y), b = divide(constant, y);
    const m = slope.top === 0 ? "" : slope.bottom === 1 && Math.abs(slope.top) === 1
      ? (slope.top < 0 ? "-x" : "x") : `${fractionText(slope)}x`;
    const intercept = (m && b.top > 0 ? "+" : "") + (m && b.top === 0 ? "" : fractionText(b));
    const value = `y=${m}${intercept}`;
    const rightText = sides[1].replace(/\s/g, "");
    return { value, standard: sides[0].trim() === "y" && (slopeIntercept.test(rightText) || endpoint(rightText) !== null) };
  } catch {
    return null;
  }
}

export function wholeNumberSet(raw: string): { value: string; unique: boolean } | null {
  if (raw.length > 120) return null;
  if (/^none$/i.test(raw.trim())) return { value: "none", unique: true };
  const items = raw.trim().split(/\s*,\s*/);
  if (items.length > 20 || !items.every(item => /^\d{1,9}$/.test(item))) return null;
  const values = items.map(Number).sort((a, b) => a - b);
  return { value: values.join(", "), unique: new Set(values).size === values.length };
}
