// The width of a line of text, from the advance of each letter in the bundled font file (render/fonts/Geist-Regular.ttf,
// 1000 units an em). The layout uses it where a line of words has a place that it cannot make wider: the step lines of a
// worked example. The typesetter still measures every text it draws (checks/fit.ts); this only chooses a layout that fits.
// text-width.test.ts reads the font file and fails when a letter here has another advance.
import { FONT_FILES, PRINTED_ROLES, TYPE_ROLES, type FontFile, type TypeRoleName } from "../type-roles";

/** The font file of the table below. */
const TABLE_FONT = "Geist-Regular.ttf";

/** The advance of each letter that a step line prints, in units of 1/1000 em. */
export const GEIST_REGULAR_ADVANCES: Readonly<Record<string, number>> = {
  " ": 250, "!": 213, "\"": 346, "#": 478, "$": 629, "%": 802, "&": 620, "'": 178, "(": 274, ")": 274, "*": 430, "+": 558, ",": 201, "-": 419, ".": 201, "/": 480,
  "0": 663, "1": 384, "2": 619, "3": 613, "4": 615, "5": 626, "6": 593, "7": 524, "8": 604, "9": 593, ":": 297, ";": 297, "<": 544, "=": 540, ">": 544, "?": 559, "@": 906,
  A: 668, B: 680, C: 703, D: 694, E: 603, F: 590, G: 700, H: 713, I: 270, J: 597, K: 640, L: 580, M: 877, N: 743, O: 739, P: 650, Q: 733, R: 672, S: 640, T: 552, U: 689,
  V: 667, W: 945, X: 606, Y: 576, Z: 544, "[": 347, "\\": 455, "]": 347, "^": 426, _: 557, "`": 248,
  a: 551, b: 595, c: 546, d: 595, e: 561, f: 395, g: 594, h: 581, i: 244, j: 260, k: 590, l: 267, m: 877, n: 581, o: 573, p: 595, q: 595, r: 379, s: 520, t: 392, u: 575,
  v: 536, w: 819, x: 585, y: 537, z: 537, "{": 389, "|": 264, "}": 389, "~": 523, "×": 502, "÷": 540, "−": 520, "→": 800, "·": 201,
};
/** A letter that the table does not hold counts as wide as one em: wider than every letter in it. */
const UNKNOWN = 1000;
/** Room for the kerning that Typst applies and this sum does not (a pair can add width), and for rounding. */
const ROOM = 1.02;

/** The width in points of `text` in the font of the table at `size` points, a little more than Typst draws it. */
export function geistRegularWidth(text: string, size: number): number {
  let units = 0;
  for (const letter of text) units += GEIST_REGULAR_ADVANCES[letter] ?? UNKNOWN;
  return (units / 1000) * size * ROOM;
}

/** A font of the family of the stacks, whose every letter has the advance of 600 units (type-roles.ts, STACK_DIGIT_PITCH). */
const isMonospaced = (font: FontFile) => FONT_FILES[font].family === FONT_FILES[TYPE_ROLES[PRINTED_ROLES.stack].font].family;

/**
 * The width in points of a line in a role, a little more than Typst draws it: the font of the table from its advances, a
 * monospaced font at 600 units a letter and the tracking of the role. A role in another font cannot be measured: Infinity.
 */
export function roleTextWidth(text: string, role: TypeRoleName): number {
  const { font, size, tracking } = TYPE_ROLES[role];
  if (`${font}.ttf` === TABLE_FONT) return geistRegularWidth(text, size);
  if (isMonospaced(font)) return [...text].length * (0.6 * size + tracking) * ROOM;
  return Infinity;
}
