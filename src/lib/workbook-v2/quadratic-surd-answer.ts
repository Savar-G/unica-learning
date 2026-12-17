import { greatestCommonDivisor } from "./contract";

interface Surd {
  center: number;
  scale: number;
  radicand: number;
  denominator: number;
}

function reduce({ center, scale, radicand, denominator }: Surd): Surd {
  for (let factor = 2; factor * factor <= radicand; factor++) {
    while (radicand % (factor * factor) === 0) {
      radicand /= factor * factor;
      scale *= factor;
    }
  }
  const common = greatestCommonDivisor(greatestCommonDivisor(center, scale), denominator);
  return { center: center / common, scale: scale / common, radicand, denominator: denominator / common };
}

function written({ center, scale, radicand, denominator }: Surd): string {
  const numerator = `${center || ""}±${scale === 1 ? "" : scale}√${radicand}`;
  return denominator === 1 ? numerator : `(${numerator})/${denominator}`;
}

export function quadraticSurdKey(center: number, radicand: number): string {
  return written(reduce({ center, scale: 1, radicand, denominator: 2 }));
}

function readBranch(raw: string) {
  const grouped = /^\((.+)\)\/([1-9]\d{0,3})$/.exec(raw);
  const body = grouped?.[1] ?? raw;
  const terms = /^([+-]?\d{1,4})?([±+-])([1-9]\d{0,3})?√([1-9]\d{0,3})(?:\/([1-9]\d{0,3}))?$/.exec(body);
  if (!terms || (grouped && terms[5])) return null;
  const denominator = Number(grouped?.[2] ?? terms[5] ?? 1);
  const center = Number(terms[1] ?? 0) * (terms[5] ? denominator : 1);
  const root = reduce({ center, scale: Number(terms[3] ?? 1), radicand: Number(terms[4]), denominator });
  return root.radicand === 1 ? null : { root, sign: terms[2] };
}

/** The larger root of a plus/minus key, for a placement question asking for a rounded value. */
export function largerQuadraticSurdRoot(value: string): number | null {
  const branch = readBranch(value);
  if (branch?.sign !== "±") return null;
  const { center, scale, radicand, denominator } = branch.root;
  return (center + scale * Math.sqrt(radicand)) / denominator;
}

/** One compact plus/minus answer or two separately written conjugates, in either order. */
export function quadraticSurdAnswer(raw: string): { value: string; reduce: boolean } | null {
  if (raw.length > 100 || /\d\s+\d/.test(raw)) return null;
  const terms = raw.trim().split(/\s*(?:,|\bor\b)\s*/).map(term => term
    .replace(/^x\s*=\s*/, "").replace(/[−–]/g, "-").replaceAll("⁄", "/")
    .replace(/\s/g, "").replaceAll("+/-", "±").replace(/sqrt\((\d+)\)/g, "√$1"));
  if (terms.length > 2) return null;
  const first = readBranch(terms[0]);
  if (!first) return null;
  const value = written(first.root);
  if (terms.length === 1) return first.sign === "±" ? { value, reduce: false } : null;
  const second = readBranch(terms[1]);
  return second && first.sign !== "±" && second.sign !== "±" && first.sign !== second.sign
    && value === written(second.root) ? { value, reduce: false } : null;
}
