import { writtenFraction } from "../contract";
import { simplestOf } from "../shapes/fraction-read";

/** Canonical exact value of a coordinate. Stored retry values may have more digits than their decimal input. */
export function pairCoordinate(raw: string): string | null {
  const [, sign, magnitude] = /^([+-]?)\s*(.+)$/.exec(raw.trim().replace(/[−–]/g, "-")) ?? [];
  if (!magnitude) return null;
  let top: bigint;
  let bottom: bigint;
  if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(magnitude)) {
    const [whole, fraction = ""] = magnitude.split(".");
    top = BigInt((whole || "0") + fraction);
    bottom = BigInt(10) ** BigInt(fraction.length);
  } else {
    const written = writtenFraction(magnitude);
    if (!written) return null;
    top = BigInt(written.value.top);
    bottom = BigInt(written.value.bottom);
  }
  let a = top;
  let b = bottom;
  while (b !== BigInt(0)) [a, b] = [b, a % b];
  const normalized = simplestOf({ top: top / a, bottom: bottom / a });
  return normalized === null ? null : (sign === "-" && top !== BigInt(0) ? "-" : "") + normalized;
}
