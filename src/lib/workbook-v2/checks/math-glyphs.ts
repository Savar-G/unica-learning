export interface AssemblyPart { print: string; extender: boolean }

export interface TallSign { variants: readonly string[]; parts: readonly AssemblyPart[] }

// External (STIX Two Math / Typst): tall '|' delimiters are assembled by repeating a single vertical bar glyph.
const BAR = "351be284687819b8";

export const TALL_SIGNS: Readonly<Record<"|" | "(" | ")" | "√", TallSign>> = {
  "|": { variants: [BAR], parts: [{ print: BAR, extender: true }, { print: BAR, extender: false }] },
  "(": {
    variants: ["b3c41d113314e59c", "54e9fe6cfd4e3238", "f1228208ea0a4b6e", "f05a048632bdb901", "1acf444062409d0a", "a3a90295ffe84b6d", "4a225e25c3833de7", "542a2865f64a3e2e", "35d25c6ac3d109e6", "658d9d244e6a2653", "e2e7c71a54b19d58", "cde67dc82e538c71", "c7d040060036c000"],
    parts: [{ print: "74b9dc490b5f9df1", extender: false }, { print: "0a509517782eb2d0", extender: true }, { print: "547529a53d3d09cf", extender: false }],
  },
  ")": {
    variants: ["c39c41813d732b0a", "f17731cf99d99863", "ae3671c0b3c8ae81", "3aa99147966db3b6", "2f21095f39ded7dd", "30c180c6f775f9ae", "97b15459353ebe27", "d5069be15f0e555d", "9649007945a6c344", "729280e46e059e45", "bf8fd2734c202606", "fb4ec9be290730a7", "cd302a3895dbe230"],
    parts: [{ print: "3d14791e01727487", extender: false }, { print: "62602d8e79f32852", extender: true }, { print: "43020113963e67ea", extender: false }],
  },
  "√": {
    variants: ["244368e341f87c69", "bf91d1d667430405", "1ad41fb3d488d3fc", "4fa85e50053b81dc"],
    parts: [{ print: "de56df09ac33761d", extender: false }, { print: "864966e718fbd80c", extender: true }, { print: "4bd85a336e1e5cf4", extender: false }],
  },
};

// External (Typst 0.15.1 / STIX Two Math): Typst applies SuperscriptBaselineDropMax (0.23) only to non-text-like frame bases, not text-like bases.
export const SUPERSCRIPT_DROP_MAX = 0.23;

export function isAssembly(sign: TallSign, prints: readonly string[]): boolean {
  if (prints.length === 1 && sign.variants.includes(prints[0])) return true;
  for (let repeat = 0; repeat <= prints.length; repeat++) {
    const built = sign.parts.flatMap((part) => Array<string>(part.extender ? repeat : 1).fill(part.print));
    if (built.length === prints.length && built.every((print, i) => print === prints[i])) return true;
    if (built.length > prints.length) return false;
  }
  return false;
}
