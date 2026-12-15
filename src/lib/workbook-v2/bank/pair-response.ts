import { simplestOf } from "../shapes/fraction-read";

const ZERO = BigInt(0);
const DECIMAL = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
// A fraction, optionally after a whole number. Leading zeros are the same number. Only a plain fraction's bottom may
// carry a sign (1/-3 is -1/3); a mixed number with a signed bottom is not an exact number as written.
const FRACTION = /^(?:(\d+) +)?(\d+) *\/ *([+-]?) *(\d+)$/;
/** Far longer than any coordinate the test pad takes, so BigInt parsing stays cheap. */
const MAX_COORDINATE_CHARS = 64;

/** Canonical exact value of a coordinate. Stored retry values may have more digits than their decimal input. */
export function pairCoordinate(raw: string): string | null {
  if (typeof raw !== "string" || raw.length > MAX_COORDINATE_CHARS) return null;
  const text = raw.trim().replace(/[−–]/g, "-").replace(/[⁄∕]/g, "/").replace(/\s+/g, " ");
  const [, sign, magnitude] = /^([+-]?) *(.+)$/.exec(text) ?? [];
  if (!magnitude) return null;
  let negative = sign === "-";
  let top: bigint;
  let bottom: bigint;
  const fraction = FRACTION.exec(magnitude);
  if (DECIMAL.test(magnitude)) {
    const [whole, decimals = ""] = magnitude.split(".");
    top = BigInt((whole || "0") + decimals);
    bottom = BigInt(10) ** BigInt(decimals.length);
  } else if (fraction) {
    const [, whole, written, bottomSign, under] = fraction;
    if (whole !== undefined && bottomSign) return null;
    bottom = BigInt(under);
    if (bottom === ZERO) return null;
    top = BigInt(whole ?? "0") * bottom + BigInt(written);
    if (bottomSign === "-") negative = !negative;
  } else {
    return null;
  }
  let a = top;
  let b = bottom;
  while (b !== ZERO) [a, b] = [b, a % b];
  const normalized = top === ZERO ? "0" : simplestOf({ top: top / a, bottom: bottom / a });
  return normalized === null ? null : (negative && top !== ZERO ? "-" : "") + normalized;
}
