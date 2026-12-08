// The width of a line of text, from the advance of each letter in the bundled font files (render/fonts/Geist-Regular.ttf,
// Geist-Medium.ttf, Geist-SemiBold.ttf and Geist-Bold.ttf, 1000 units an em). The layout uses it where a line of words has
// a place that it cannot make wider: the step lines of a worked example, the unit after the answer box of a word problem
// and the title of a topic. The typesetter still measures every text it draws (checks/fit.ts); this only chooses a layout
// that fits. text-width.test.ts reads the font files and fails when a letter here has another advance.
import { FONT_FILES, PRINTED_ROLES, TYPE_ROLES, type FontFile, type TypeRoleName } from "../type-roles";

/** The advance of each letter, in units of 1/1000 em, in the four Geist fonts that the layout measures. */
export const GEIST_REGULAR_ADVANCES: Readonly<Record<string, number>> = {
  " ": 250, "!": 213, "\"": 346, "#": 478, "$": 629, "%": 802, "&": 620, "'": 178, "(": 274, ")": 274, "*": 430, "+": 558, ",": 201, "-": 419, ".": 201, "/": 480,
  "0": 663, "1": 384, "2": 619, "3": 613, "4": 615, "5": 626, "6": 593, "7": 524, "8": 604, "9": 593, ":": 297, ";": 297, "<": 544, "=": 540, ">": 544, "?": 559, "@": 906,
  A: 668, B: 680, C: 703, D: 694, E: 603, F: 590, G: 700, H: 713, I: 270, J: 597, K: 640, L: 580, M: 877, N: 743, O: 739, P: 650, Q: 733, R: 672, S: 640, T: 552, U: 689,
  V: 667, W: 945, X: 606, Y: 576, Z: 544, "[": 347, "\\": 455, "]": 347, "^": 426, _: 557, "`": 248,
  a: 551, b: 595, c: 546, d: 595, e: 561, f: 395, g: 594, h: 581, i: 244, j: 260, k: 590, l: 267, m: 877, n: 581, o: 573, p: 595, q: 595, r: 379, s: 520, t: 392, u: 575,
  v: 536, w: 819, x: 585, y: 537, z: 537, "{": 389, "|": 264, "}": 389, "~": 523, "×": 502, "÷": 540, "−": 520, "→": 800, "·": 201,
};
export const GEIST_MEDIUM_ADVANCES: Readonly<Record<string, number>> = {
  "0": 673, "1": 406, "2": 630, "3": 625, "4": 629, "5": 641, "6": 604, "7": 531, "8": 624, "9": 606, " ": 243, "!": 228, "\"": 361, "#": 515, "$": 643,
  "%": 810, "&": 649, "'": 186, "(": 290, ")": 290, "*": 427, "+": 562, ",": 213, "-": 418, ".": 213, "/": 494, ":": 302, ";": 302, "<": 546, "=": 544,
  ">": 546, "?": 570, "@": 925, A: 689, B: 688, C: 713, D: 701, E: 609, F: 595, G: 713, H: 716, I: 280, J: 607, K: 656, L: 583, M: 890, N: 745, O: 751, P: 657,
  Q: 745, R: 680, S: 654, T: 568, U: 694, V: 688, W: 968, X: 633, Y: 594, Z: 561, "[": 361, "\\": 470, "]": 361, "^": 438, _: 558, "`": 258, a: 565, b: 608,
  c: 563, d: 608, e: 576, f: 412, g: 607, h: 591, i: 256, j: 284, k: 609, l: 282, m: 885, n: 591, o: 588, p: 608, q: 608, r: 394, s: 537, t: 410, u: 586,
  v: 560, w: 829, x: 607, y: 553, z: 552, "{": 395, "|": 274, "}": 395, "~": 523, "×": 515, "÷": 548, "−": 528, "→": 798, "·": 213,
};
export const GEIST_SEMIBOLD_ADVANCES: Readonly<Record<string, number>> = {
  "0": 683, "1": 427, "2": 642, "3": 637, "4": 643, "5": 656, "6": 615, "7": 538, "8": 644, "9": 618, " ": 236, "!": 243, "\"": 376, "#": 552, "$": 656,
  "%": 818, "&": 677, "'": 195, "(": 306, ")": 306, "*": 424, "+": 566, ",": 225, "-": 418, ".": 225, "/": 508, ":": 306, ";": 306, "<": 548, "=": 548,
  ">": 548, "?": 581, "@": 944, A: 709, B: 695, C: 724, D: 708, E: 615, F: 600, G: 726, H: 719, I: 290, J: 617, K: 672, L: 586, M: 902, N: 748, O: 763, P: 664,
  Q: 757, R: 689, S: 668, T: 584, U: 699, V: 709, W: 991, X: 660, Y: 613, Z: 577, "[": 375, "\\": 485, "]": 375, "^": 450, _: 560, "`": 268, a: 580, b: 621,
  c: 580, d: 621, e: 591, f: 429, g: 620, h: 601, i: 269, j: 308, k: 628, l: 297, m: 892, n: 601, o: 603, p: 621, q: 621, r: 409, s: 553, t: 427, u: 597,
  v: 584, w: 839, x: 628, y: 570, z: 567, "{": 401, "|": 284, "}": 401, "~": 523, "×": 528, "÷": 556, "−": 536, "→": 796, "·": 225,
};
export const GEIST_BOLD_ADVANCES: Readonly<Record<string, number>> = {
  "0": 693, "1": 449, "2": 653, "3": 650, "4": 656, "5": 671, "6": 627, "7": 544, "8": 664, "9": 631, " ": 228, "!": 257, "\"": 390, "#": 589, "$": 670,
  "%": 825, "&": 706, "'": 203, "(": 323, ")": 323, "*": 422, "+": 570, ",": 236, "-": 417, ".": 236, "/": 522, ":": 311, ";": 311, "<": 550, "=": 552,
  ">": 550, "?": 591, "@": 962, A: 730, B: 703, C: 734, D: 716, E: 622, F: 604, G: 738, H: 721, I: 300, J: 627, K: 689, L: 589, M: 915, N: 750, O: 776, P: 672,
  Q: 769, R: 697, S: 681, T: 599, U: 703, V: 730, W: 1015, X: 688, Y: 631, Z: 594, "[": 390, "\\": 501, "]": 390, "^": 461, _: 561, "`": 278, a: 594, b: 634,
  c: 598, d: 634, e: 605, f: 447, g: 634, h: 611, i: 281, j: 331, k: 647, l: 313, m: 900, n: 611, o: 618, p: 634, q: 634, r: 425, s: 570, t: 445, u: 607,
  v: 609, w: 849, x: 650, y: 586, z: 583, "{": 408, "|": 294, "}": 408, "~": 523, "×": 540, "÷": 564, "−": 544, "→": 794, "·": 236,
};
/** The tables by font file. */
export const ADVANCE_TABLES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "Geist-Regular.ttf": GEIST_REGULAR_ADVANCES, "Geist-Medium.ttf": GEIST_MEDIUM_ADVANCES, "Geist-SemiBold.ttf": GEIST_SEMIBOLD_ADVANCES, "Geist-Bold.ttf": GEIST_BOLD_ADVANCES,
};

/**
 * The most that a letter which the fonts can print (contract.ts, `isPrintable`) draws outside its advance box, to the left
 * or to the right, in units of 1/1000 em, in each bundled text font. The "j" of Geist Regular starts 5 units left of its
 * box, so a line that starts with it prints a little left of its rectangle. text-width.test.ts reads the glyph bounds of
 * the font files and fails when a number here differs from them.
 */
export const GLYPH_OVERHANGS: Readonly<Record<string, number>> = {
  "Geist-Regular.ttf": 10, "Geist-Medium.ttf": 7, "Geist-SemiBold.ttf": 7, "Geist-Bold.ttf": 7,
  "GeistMono-Regular.ttf": 0, "GeistMono-SemiBold.ttf": 1, "GeistMono-Bold.ttf": 7,
};
/** A letter that a table does not hold counts as wide as one em: wider than every letter in it. */
const UNKNOWN = 1000;
/** Room for the kerning that Typst applies and this sum does not (a pair can add width), and for rounding. */
const ROOM = 1.02;

/** The width in points of `text` in the font of a table at `size` points, a little more than Typst draws it (`room`). */
function tableWidth(table: Readonly<Record<string, number>>, text: string, size: number, room = ROOM): number {
  let units = 0;
  for (const letter of text) units += table[letter] ?? UNKNOWN;
  return (units / 1000) * size * room;
}

export const geistRegularWidth = (text: string, size: number): number => tableWidth(GEIST_REGULAR_ADVANCES, text, size);

/** How far in points a letter of a role can print outside the advance boxes of its line: a font that is not bundled counts as the widest. */
export function roleOverhang(role: TypeRoleName): number {
  const { font, size } = TYPE_ROLES[role];
  return ((GLYPH_OVERHANGS[`${font}.ttf`] ?? Math.max(...Object.values(GLYPH_OVERHANGS))) / 1000) * size;
}

/** A font of the family of the stacks, whose every letter has the advance of 600 units (type-roles.ts, STACK_DIGIT_PITCH). */
const isMonospaced = (font: FontFile) => FONT_FILES[font].family === FONT_FILES[TYPE_ROLES[PRINTED_ROLES.stack].font].family;

function roleWidth(text: string, role: TypeRoleName, room: number): number {
  const { font, size, tracking } = TYPE_ROLES[role];
  const table = ADVANCE_TABLES[`${font}.ttf`];
  if (table) return tableWidth(table, text, size, room) + [...text].length * tracking * room;
  if (isMonospaced(font)) return [...text].length * (0.6 * size + tracking) * room;
  return Infinity;
}

/**
 * The width in points of a line in a role, a little more than Typst draws it: a font of a table from its advances, a
 * monospaced font at 600 units a letter, each with the tracking of the role. A role in another font cannot be measured:
 * Infinity.
 */
export const roleTextWidth = (text: string, role: TypeRoleName): number => roleWidth(text, role, ROOM);

/**
 * The same with no room: the advances and the tracking alone. Typst drew each approved title of Level 3 from 1% to 2.5%
 * narrower than this, because the kerning of Geist mostly takes width away. A check that refuses content before the
 * drawings uses it, so that the room does not refuse a line that fits; the typesetter still measures every line that it
 * draws, and finds a line that a wider pair pushes out of its place.
 */
export const roleAdvanceWidth = (text: string, role: TypeRoleName): number => roleWidth(text, role, 1);
