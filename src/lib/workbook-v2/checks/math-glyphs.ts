// What the PDF check knows of the pinned STIX Two Math file (render/pins.ts), read from its MATH table: the glyphs that
// Typst may draw a tall sign with, by the print of their outlines (cff.ts), and a constant of its exponents. A test reads all
// of it again from the pinned file (cff.test.ts), so another font file or another reading fails there first.

/** A part of the vertical assembly of a tall sign: the print of its glyph, and whether Typst may repeat it to make the sign taller. */
export interface AssemblyPart { print: string; extender: boolean }

/**
 * A sign that Typst can make taller: the prints of the sizes that it draws as one glyph (the sign itself first), and the
 * parts that it builds a taller sign from, from the bottom up. Each size is an extended shape of the MATH table, which
 * Typst does not take as text-like; the glyph that a script draws for the sign (ssty) is none of them.
 */
export interface TallSign { variants: readonly string[]; parts: readonly AssemblyPart[] }

/** The pinned font draws a tall | from one glyph: Typst repeats the bar as many times as it needs. */
const BAR = "351be284687819b8";

export const TALL_SIGNS: Readonly<Record<"|" | "(" | ")" | "√", TallSign>> = {
  "|": { variants: [BAR], parts: [{ print: BAR, extender: true }, { print: BAR, extender: false }] },
  "(": {
    variants: ["b3c41d113314e59c", "54e9fe6cfd4e3238", "f1228208ea0a4b6e", "f05a048632bdb901", "1acf444062409d0a", "a3a90295ffe84b6d", "4a225e25c3833de7", "542a2865f64a3e2e", "35d25c6ac3d109e6", "658d9d244e6a2653", "e2e7c71a54b19d58", "cde67dc82e538c71", "c7d040060036c000"],
    // ⎝ (U+239D), ⎜ (U+239C) and ⎛ (U+239B).
    parts: [{ print: "74b9dc490b5f9df1", extender: false }, { print: "0a509517782eb2d0", extender: true }, { print: "547529a53d3d09cf", extender: false }],
  },
  ")": {
    variants: ["c39c41813d732b0a", "f17731cf99d99863", "ae3671c0b3c8ae81", "3aa99147966db3b6", "2f21095f39ded7dd", "30c180c6f775f9ae", "97b15459353ebe27", "d5069be15f0e555d", "9649007945a6c344", "729280e46e059e45", "bf8fd2734c202606", "fb4ec9be290730a7", "cd302a3895dbe230"],
    // ⎠ (U+23A0), ⎟ (U+239F) and ⎞ (U+239E).
    parts: [{ print: "3d14791e01727487", extender: false }, { print: "62602d8e79f32852", extender: true }, { print: "43020113963e67ea", extender: false }],
  },
  "√": {
    variants: ["244368e341f87c69", "bf91d1d667430405", "1ad41fb3d488d3fc", "4fa85e50053b81dc"],
    // The foot and the lower stroke (uni221A.s4), the upright (uni221A.x) and the top (uni221A.t).
    parts: [{ print: "de56df09ac33761d", extender: false }, { print: "864966e718fbd80c", extender: true }, { print: "4bd85a336e1e5cf4", extender: false }],
  },
};

/**
 * SuperscriptBaselineDropMax of the pinned font, as a part of the size of the base: Typst raises an exponent over a base
 * that is not text-like at least so far that its baseline is no more than this below the top of its base (scripts.rs of
 * Typst 0.15.1). Since the top of a base is never below the top of its ink, the baseline of such an exponent is never more
 * than this below the top of the ink of its base. Over a text-like base Typst does not use it.
 */
export const SUPERSCRIPT_DROP_MAX = 0.23;

/**
 * Whether the prints of the pieces of a tall sign, from the bottom up, are the sign as Typst draws it: one of its sizes, or
 * its parts in their order, each extender repeated as many times as each other extender (Typst repeats them all alike)
 * and each other part once.
 */
export function isAssembly(sign: TallSign, prints: readonly string[]): boolean {
  if (prints.length === 1 && sign.variants.includes(prints[0])) return true;
  for (let repeat = 0; repeat <= prints.length; repeat++) {
    const built = sign.parts.flatMap((part) => Array<string>(part.extender ? repeat : 1).fill(part.print));
    if (built.length === prints.length && built.every((print, i) => print === prints[i])) return true;
    if (built.length > prints.length) return false;
  }
  return false;
}
