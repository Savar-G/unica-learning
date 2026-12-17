// What notation draws, as the PDF check reads it: each character of the math font and each stroke, in the order that the
// pinned Typst draws them. `page.typ` draws each kind of node with one fixed function, so the order follows from the nodes:
// a stacked fraction draws its top, its bottom and then its bar; a root draws its index, its sign, its bar and then what is
// under it; an attachment draws its base, then what is above it, then what is below it.
import { isAssembly, SUPERSCRIPT_DROP_MAX, TALL_SIGNS } from "./math-glyphs";
import { UNNAMED, type PdfInk } from "./pdf-file";
import { EPSILON } from "./rects";
import { notationText, SIGNS, type Notation, type Sign } from "../notation";

/** The mark of a stroke: the bar of a fraction or the top of a root. Every other mark is one character. */
export const BAR = "bar";

/** The signs that the math font draws with another character than the one of the node. */
const DRAWN_SIGN: Partial<Record<Sign, string>> = { "·": "⋅" };

/** The characters that the math font draws for the signs of notation. */
const SIGN_MARKS: ReadonlySet<string> = new Set(SIGNS.map((sign) => DRAWN_SIGN[sign] ?? sign));
/**
 * The math axis of the math font, as a part of the size: Typst sets each sign in the middle of it. The ink of −, ⋅ and =
 * starts above the baseline (0.103 to 0.228 of the size, measured at 6.6 to 18 points), and the axis is inside the ink of
 * every sign at those sizes, at least 0.03 of the size from its top and its bottom.
 */
const AXIS = 0.258;

/**
 * The line by which the PDF check finds a text of the math font in the box of its notation: its baseline, or the axis for a
 * sign. The box is round the ink, so it can end above the baseline of a − under a fraction bar.
 */
export const inkLine = ({ text, y, size }: { text: string; y: number; size: number }): number => (isSign(text) ? y - AXIS * size : y);
const isSign = (text: string) => [...text].every((c) => SIGN_MARKS.has(c));

/**
 * The italic letters that the math font draws for the letters of notation: Latin (U+1D434 to U+1D467, with U+210E for h)
 * and Greek (U+1D6E2 to U+1D71B). Only these read as their plain letters; every other character stays itself, so a small
 * digit below or above the line (₂, ²) or a bold digit is never a plain digit.
 */
const ITALIC = /^[\u{1D434}-\u{1D467}\u{1D6E2}-\u{1D71B}\u{210E}]$/u;

/** The characters of a text that draw ink, each as plain text. */
const plain = (text: string): string[] => [...text].filter((c) => c.trim() !== "").map((c) => (ITALIC.test(c) ? c.normalize("NFKC") : c));

/**
 * Where a mark stands in each node around it whose parts the check places: the top, the bottom or the bar of a stacked
 * fraction; the index, the sign, the bar of a root or a mark under it; the base or the exponent of a power. A limit or an
 * integral sign with its limits is one unit, whose marks the check does not place. Each such node has its own number, also
 * when one node object is in two places of the notation.
 */
type Place =
  | { kind: "fraction"; part: "top" | "bottom" | "bar" }
  | { kind: "root"; part: "index" | "sign" | "bar" | "under" }
  | { kind: "power"; part: "base" | "exponent" }
  | { kind: "limit"; part: "all" }
  /** `bounded` when it has its limits: Typst then sets it as a script node, and otherwise as one glyph. */
  | { kind: "integral"; part: "all"; bounded: boolean };
type Part = Place & { node: number; text: string };
/**
 * A mark, the nodes that it is a part of, and the math style that Typst sets it in. The two brackets or bars round a group,
 * an absolute value or the arguments of a function have one `pair` number: Typst makes both as tall as what is between them.
 */
interface Mark { mark: string; in: readonly Part[]; style: MathStyle; pair?: number; afterSign?: Mark }

const FRACTION_SIGNS: ReadonlySet<string> = new Set(["+", "−", "±"]);

/**
 * The math styles of TeX and Typst, from the largest: display, text, script and script of script. Notation alone on its
 * line (math ink) starts in display, and notation in the line of a flow in text.
 */
export type MathStyle = 0 | 1 | 2 | 3;
export const DISPLAY: MathStyle = 0;
export const TEXT: MathStyle = 1;
/**
 * The size of a character of each style, as a part of the size of its role: the ScriptPercentScaleDown (70) and the
 * ScriptScriptPercentScaleDown (55) of the MATH table of STIX Two Math. The pinned Typst sets an exponent of 18 points in
 * 12.6 points and the index of a root in 9.9.
 */
const STYLE_SCALE: Readonly<Record<MathStyle, number>> = { 0: 1, 1: 1, 2: 0.7, 3: 0.55 };
/** The style of the top and the bottom of a stacked fraction: one step smaller, so display gives text. */
const fractionStyle = (style: MathStyle): MathStyle => (style === 0 ? 1 : style === 1 ? 2 : 3);
/** The style of what is above or below a mark (an exponent, a limit): script, or script of script inside a script. */
const scriptStyle = (style: MathStyle): MathStyle => (style <= 1 ? 2 : 3);
/** The index of a root is always in the script of script. */
const INDEX_STYLE: MathStyle = 3;

/** The marks that the notation must draw, in their order, each with the nodes that it is a part of and its style. */
function marksOf(n: Notation, around: readonly Part[], style: MathStyle, count = { nodes: 0, pairs: 0 }): Mark[] {
  const within = (at: readonly Part[], as: MathStyle, ...parts: (Notation | string | null)[]) => parts.flatMap((p) => (p === null ? [] : typeof p === "string" ? plain(p).map((mark) => ({ mark, in: at, style: as })) : marksOf(p, at, as, count)));
  const all = (...parts: (Notation | string | null)[]): Mark[] => within(around, style, ...parts);
  /** The marks of a body between two brackets or bars that Typst makes as tall as it. */
  const enclosed = (open: string, close: string, ...body: (Notation | string)[]): Mark[] => {
    const pair = count.pairs++;
    return [{ mark: open, in: around, style, pair }, ...all(...body), { mark: close, in: around, style, pair }];
  };
  /** A function that gives the parts of this node, which gets its number here. */
  const parts = () => {
    const node = count.nodes++;
    return (place: Place): Part[] => [...around, { ...place, node, text: notationText(n) }];
  };
  const stacked = (top: Notation, bottom: Notation): Mark[] => {
    const of = parts();
    const smaller = fractionStyle(style);
    return [...marksOf(top, of({ kind: "fraction", part: "top" }), smaller, count), ...marksOf(bottom, of({ kind: "fraction", part: "bottom" }), smaller, count), { mark: BAR, in: of({ kind: "fraction", part: "bar" }), style }];
  };
  switch (n.kind) {
    case "num": return all(n.text);
    case "var": return all(n.name);
    case "sign": return all(DRAWN_SIGN[n.sign] ?? n.sign);
    case "row": {
      const marks: Mark[] = [];
      for (const [index, item] of n.items.entries()) {
        const next = all(item);
        const previous = n.items[index - 1];
        if (item.kind === "frac" && item.form === "stacked" && previous?.kind === "sign" && FRACTION_SIGNS.has(previous.sign)) {
          next[next.length - 1].afterSign = marks[marks.length - 1];
        }
        marks.push(...next);
      }
      return marks;
    }
    case "group": return enclosed("(", ")", n.body);
    case "frac": return n.form === "inline" ? all(n.num, "/", n.den) : stacked(n.num, n.den);
    case "mixed": return [...all(n.whole), ...stacked(n.num, n.den)];
    case "power": {
      const of = parts();
      return [...marksOf(n.base, of({ kind: "power", part: "base" }), style, count), ...marksOf(n.exponent, of({ kind: "power", part: "exponent" }), scriptStyle(style), count)];
    }
    case "root": {
      const of = parts();
      return [...within(of({ kind: "root", part: "index" }), INDEX_STYLE, n.index), ...within(of({ kind: "root", part: "sign" }), style, "√"), { mark: BAR, in: of({ kind: "root", part: "bar" }), style }, ...marksOf(n.radicand, of({ kind: "root", part: "under" }), style, count)];
    }
    case "abs": return enclosed("|", "|", n.body);
    case "apply": return [...all(n.name), ...enclosed("(", ")", ...n.args.flatMap((arg, i) => (i === 0 ? [arg] : [",", arg])))];
    case "limit": {
      const at = parts()({ kind: "limit", part: "all" });
      return [...within(at, style, "lim"), ...within(at, scriptStyle(style), n.variable, "→", n.to), ...all(n.body)];
    }
    case "integral": {
      const at = parts()({ kind: "integral", part: "all", bounded: n.lower !== null });
      return [...within(at, style, "∫"), ...within(at, scriptStyle(style), n.upper, n.lower), ...all(n.body, "d", n.variable)];
    }
  }
}

/** The marks that the notation must draw, in their order. */
export const notationMarks = (n: Notation): string[] => marksOf(n, [], DISPLAY).map((m) => m.mark);

/** Signs that Typst makes taller by drawing pieces of them, one above the other, at one place on the line. */
const PIECES = new Set(["|", "(", ")", "√"]);
type TextInk = Extract<PdfInk, { kind: "text" }>;

/**
 * Whether a text is the next piece of the tall sign whose last piece is `before`. Typst draws the pieces from the bottom
 * up, one glyph each, in one column of the math font: the same place on the line, size and width, each above the one
 * before it and less than twice the size higher. The first piece names the sign. A later piece names it too, or has no
 * name (`UNNAMED`); an unnamed glyph anywhere else stays a mark of its own, which no notation has.
 */
function isPiece(sign: TextInk, before: TextInk, ink: TextInk): boolean {
  const column = ink.glyphs === 1 && Math.abs(ink.x - sign.x) <= EPSILON && ink.size === sign.size && Math.abs(ink.w - sign.w) <= EPSILON && ink.font === sign.font;
  const above = before.y - ink.y > 0 && before.y - ink.y < 2 * ink.size;
  return column && above && (ink.text === sign.text || ink.text === UNNAMED);
}

/** A mark that the PDF draws, with its inks: one, or each piece of a tall sign from the bottom up. */
interface Drawn { mark: string; inks: PdfInk[] }

/** The marks that a group of the PDF draws, in their order. The pieces of one tall sign are one mark. */
function drawnOf(inks: readonly PdfInk[]): Drawn[] {
  const marks: Drawn[] = [];
  // The first and the last piece of the tall sign that the next text may go on, and the mark of that sign.
  let sign: { first: TextInk; last: TextInk; mark: Drawn } | null = null;
  for (const ink of inks) {
    if (ink.kind === "text" && sign && isPiece(sign.first, sign.last, ink)) {
      sign.last = ink;
      sign.mark.inks.push(ink);
      continue;
    }
    const before = marks.length;
    if (ink.kind === "line") marks.push({ mark: BAR, inks: [ink] });
    else if (ink.kind === "text") marks.push(...plain(ink.text).map((mark) => ({ mark, inks: [ink] })));
    sign = ink.kind === "text" && ink.glyphs === 1 && PIECES.has(ink.text) && marks.length === before + 1 ? { first: ink, last: ink, mark: marks[before] } : null;
  }
  return marks;
}

export const drawnMarks = (inks: readonly PdfInk[]): string[] => drawnOf(inks).map((m) => m.mark);

/** The marks for a message, in their order: each character in quotes, and each stroke as "a bar". */
export function showMarks(marks: readonly string[]): string {
  const parts = marks.map((m) => (m === BAR ? "a bar" : `"${m}"`));
  if (parts.length === 0) return "nothing";
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * Room for rounding, in points: how far a mark under a bar may stand past an end of the bar, how far the two ends of a bar
 * may stand from one line, how far the bar of a root may start from the right side of its sign, and how far a mark may
 * start left of the right side of the mark before it in its part. Typst ends the bar of a fraction or a root where the
 * widest part under it ends, starts the bar of a root at its sign, draws each bar level, and puts each mark after the one
 * before it with no kerning; over some 2,100 drawings, the numbers of the PDF put each of them less than 0.0001 points
 * from that place.
 */
const ROOM = 0.01;
/** Minimum painted gap from a sign to the start of the next stacked bar, relative to the sign size. */
const SIGN_FRACTION_GAP = 0.15;
// The pinned STIX Two Math +, − and ± advance 720 units and end at 658 units of their 1000-unit em.
const FRACTION_SIGN_RIGHT_BEARING = 0.062;
/**
 * How far the line of each mark of an exponent stands above the lowest line of its base at the least, as a part of the
 * size of the base. Over the same drawings, Typst put the lowest mark of an exponent 0.12 of that size above the base at
 * the least (0.79 points for the smallest base), so this is far under it and far above rounding.
 */
const POWER_RISE = 0.03;
/**
 * How far a bar may go past the marks of its fraction or root, as a part of the size of the largest of them. Typst leaves
 * room after the last mark of some parts: 0.1 of its size round each stacked fraction, and a little after each exponent.
 * Over the same drawings a bar went past its marks by 0.15 of that size at the most. A bar that reaches over the mark next
 * to its fraction or root is refused with less room than this: that mark is then not to the right of it.
 */
const BAR_REACH = 0.3;
/**
 * How far a tall sign may stop short of what it must reach, as a part of its size: a bracket or bar of what it encloses, and
 * a root sign that Typst builds from pieces of its bar and of the bottom of what is under it. Typst makes a bracket at least
 * as tall as twice the farthest reach of what it encloses from the math axis, less 0.1 of its size, round the axis, so each
 * end stops at most 0.05 of its size short; a root sign it makes at least as tall as its bar and what is under it. The
 * outline of a glyph stops 0.001 of the size inside the advance that Typst measures. A bracket that lost a piece is also
 * shorter than the one on its other side, or has a gap, or is not the parts of its sign.
 */
const REACH = 0.1;
/**
 * The width of a bar at the least, as a part of the size of the largest mark of its fraction or root. Typst draws the bar
 * of a fraction and of a root 0.068 of its size wide, and so 0.068 of the size of that mark at the least: half of that.
 */
const BAR_WEIGHT = 0.034;
/**
 * The width of a bar at the most, as a part of the size of the largest mark of its fraction or root: twice the width that
 * Typst draws. A bar is 0.068 of the size of its own fraction, whose marks are at least 0.55 of that size (two steps
 * smaller), so it is 0.124 of their size at the most; the widest bar of the drawings was that.
 */
const BAR_HEAVY = 0.136;
/**
 * How far below the paint of its bar the baseline of each character under a fraction bar or a root stands at the least, as
 * a part of the size of that character, when it is not a sign (SIGN_CLEAR). Over the drawings a digit stood at least 0.73
 * of its size below it, so a bar whose paint reaches down over the characters under it is refused.
 */
const UNDER_BAR = 0.3;
/**
 * How far from the paint of a bar the axis of a sign stands at the least, on its side, as a part of the size of the sign:
 * above a bar and below it. Typst sets the parts of a fraction and what is under a root by the box round their ink, and
 * the axis is in the middle of the ink of a sign, so a sign is placed against a bar by its axis, not its baseline. Over the
 * drawings the axis of a sign stood at least 0.098 of its size from the paint (a − over a smaller sign in the top of a
 * fraction in the index of a root, (x⁄(−))⁄8; otherwise 0.226 or more): the baseline of a − in the top of a fraction above
 * another bar can be below the paint of that bar. A sign on the bar is still refused.
 */
const SIGN_CLEAR = 0.09;
/**
 * Where the index of a root stands, as parts of the size of its sign: its right side left of the right side of the sign
 * (where the sign goes up to the bar) by 0.2 at the least, and its baseline above the lowest baseline under the root by
 * 0.15 at the least. Over the drawings Typst put it 0.46 and 0.27 of that size from those lines at the least.
 */
const INDEX_LEFT = 0.2;
const INDEX_RISE = 0.15;

/** The painted top and bottom of an ink: of a stroke, the edges of its paint; of a text, the ink of its glyphs (pdf-file.ts). */
function paintOf(ink: PdfInk): { tops: number[]; bottoms: number[] } {
  if (ink.kind === "line") return { tops: [Math.min(ink.from.y, ink.to.y) - ink.width / 2], bottoms: [Math.max(ink.from.y, ink.to.y) + ink.width / 2] };
  const glyphs = ink.kind === "text" ? (ink.paint ?? []).filter((p) => p !== null) : [];
  return { tops: glyphs.map((p) => p.top), bottoms: glyphs.map((p) => p.bottom) };
}

/**
 * The lines that letters stand on, the lines by which they stand against a bar (`inkLine`: the axis for a sign), the left
 * and right ends, the painted tops and bottoms, the size of the letters and the width of the strokes, of the inks of one
 * mark, how many pieces it has (more than one for a tall sign that Typst builds from pieces), and whether all its texts
 * are signs. A stroke stands where it is drawn, and has no size.
 */
function placeOf(inks: readonly PdfInk[]): { ys: number[]; lines: number[]; xs: number[]; tops: number[]; bottoms: number[]; size: number; width: number; sign: boolean; pieces: number } {
  const each = inks.map((ink) => ({ ...paintOf(ink), ...(ink.kind === "line" ? { ys: [ink.from.y, ink.to.y], lines: [ink.from.y, ink.to.y], xs: [ink.from.x, ink.to.x], size: 0, width: ink.width, sign: false } : ink.kind === "text" ? { ys: [ink.y], lines: [inkLine(ink)], xs: [ink.x, ink.x + ink.w], size: ink.size, width: Infinity, sign: isSign(ink.text) } : { ys: [], lines: [], xs: [], size: 0, width: Infinity, sign: false }) }));
  return { ys: each.flatMap((p) => p.ys), lines: each.flatMap((p) => p.lines), xs: each.flatMap((p) => p.xs), tops: each.flatMap((p) => p.tops), bottoms: each.flatMap((p) => p.bottoms), size: Math.max(0, ...each.map((p) => p.size)), width: Math.min(...each.map((p) => p.width)), sign: each.length > 0 && each.every((p) => p.sign), pieces: inks.length };
}

type Placed = ReturnType<typeof placeOf>;
/**
 * The marks of one node in their parts, with their places, and with a line when the mark is one glyph on a line that is in
 * no smaller node of the part.
 */
type Parted = ({ name: string; part: Part["part"]; line?: number; baseline?: number; frame: boolean } & Placed)[];
const leftOf = (marks: readonly Placed[]) => Math.min(...marks.flatMap((m) => m.xs));
/** The highest painted top and the lowest painted bottom of marks. */
const topOf = (marks: readonly Placed[]) => Math.min(...marks.flatMap((m) => m.tops));
const bottomOf = (marks: readonly Placed[]) => Math.max(...marks.flatMap((m) => m.bottoms));
const rightOf = (marks: readonly Placed[]) => Math.max(...marks.flatMap((m) => m.xs));
const sizeOf = (marks: readonly Placed[]) => Math.max(0, ...marks.map((m) => m.size));

function signedFractionProblem(asked: readonly Mark[], drawn: readonly Drawn[]): string | null {
  const signs = new Map<Mark, Placed>();
  for (const [index, mark] of asked.entries()) {
    if (FRACTION_SIGNS.has(mark.mark)) signs.set(mark, placeOf(drawn[index].inks));
    const preceding = mark.afterSign;
    if (!preceding) continue;
    const sign = signs.get(preceding);
    if (!sign) continue;
    const bar = placeOf(drawn[index].inks);
    const gap = leftOf([bar]) - rightOf([sign]) + FRACTION_SIGN_RIGHT_BEARING * sign.size;
    if (gap + ROOM < SIGN_FRACTION_GAP * sign.size) {
      return `with "${preceding.mark}" too close to the bar of the fraction "${mark.in.at(-1)?.text}"`;
    }
  }
  return null;
}
/**
 * The highest and the lowest line by which a mark stands against a bar: of a stroke, the edges of its paint; of a text,
 * its `inkLine`, so the axis of a sign.
 */
const highOf = (m: Placed) => Math.min(...m.lines) - (m.width === Infinity ? 0 : m.width / 2);
const lowOf = (m: Placed) => Math.max(...m.lines) + (m.width === Infinity ? 0 : m.width / 2);
/**
 * How far from the paint of a bar a mark must stand on its side: a sign SIGN_CLEAR of its size above or below it; another
 * character on the top with its baseline above it, and under the bar UNDER_BAR of its size below it; a stroke clear of it.
 */
const clearOf = (m: Placed, under: boolean) => (m.width !== Infinity ? 0 : m.sign ? SIGN_CLEAR * m.size : under ? UNDER_BAR * m.size : 0);

/**
 * What is wrong with the bar of a fraction or a root and the marks above and below it. The bar is level, not too thin and
 * not too thick; its paint is below every mark of the top of a fraction and above every mark of its bottom or under a root;
 * it reaches across all of them, and not further than the widest of them, so that it covers no mark beside them; the bar of
 * a root starts at its sign, and the index of a root stands above the left of its sign.
 */
function barProblem(kind: "fraction" | "root", text: string, marks: Parted): string | null {
  const bar = marks.find((m) => m.part === "bar");
  if (!bar) return null;
  const node = `the ${kind} "${text}"`;
  if (Math.abs(bar.ys[0] - bar.ys[1]) > ROOM) return `with the bar of ${node} not level`;
  const size = sizeOf(marks);
  if (bar.width < BAR_WEIGHT * size) return `with the bar of ${node} too thin`;
  if (bar.width > BAR_HEAVY * size) return `with the bar of ${node} too thick`;
  const [above, below, left, right] = [highOf(bar), lowOf(bar), leftOf([bar]), rightOf([bar])];
  const parts = marks.filter((m) => m.part === "top" || m.part === "bottom" || m.part === "under");
  for (const m of parts) {
    if (m.part === "top" ? lowOf(m) + clearOf(m, false) >= above : highOf(m) - clearOf(m, true) <= below) return `with ${m.name} of ${node} on the wrong side of its bar`;
    // Typst leaves a gap between the box of each part and the bar, and the box is round the ink: no paint of a part
    // reaches the paint of the bar.
    if (m.part === "top" ? bottomOf([m]) > above + ROOM : topOf([m]) < below - ROOM) return `with ${m.name} of ${node} painted over its bar`;
    if (!m.xs.every((x) => x >= left - ROOM && x <= right + ROOM)) return `with the bar of ${node} too short to reach across ${m.name}`;
  }
  const sign = marks.filter((m) => m.part === "sign");
  if (kind === "root" && Math.abs(left - rightOf(sign)) > ROOM) return `with the bar of ${node} not starting at its sign`;
  // A root sign that Typst builds from pieces goes from its bar down past what is under it: Typst makes it that tall.
  const reach = REACH * sizeOf(sign) + ROOM;
  if (kind === "root" && sign.some((m) => m.pieces > 1) && (topOf(sign) > above + reach || bottomOf(sign) < bottomOf(parts) - reach)) return `with the sign of ${node} not reaching from its bar past what is under it`;
  if (right > rightOf(parts) + BAR_REACH * size || (kind === "fraction" && left < leftOf(parts) - BAR_REACH * size)) return `with the bar of ${node} too long`;
  const index = marks.filter((m) => m.part === "index");
  if (index.length > 0 && (rightOf(index) > rightOf(sign) - INDEX_LEFT * sizeOf(sign) || Math.max(...index.flatMap((m) => m.lines)) > Math.max(...parts.flatMap((m) => m.ys)) - INDEX_RISE * sizeOf(sign))) return `with the index of ${node} not above the left of its sign`;
  return null;
}

/**
 * What is wrong with a power: each mark of its exponent stands clearly above the lowest line of its base, and to its right,
 * and the exponent is not dropped below the top of a tall base. Typst sets the baseline of an exponent at most
 * SUPERSCRIPT_DROP_MAX of the size of its base below the top of the base when the base is not text-like (a mark of it is
 * set as a `frame`), so the highest line that a character of the exponent stands on (on the baseline of the exponent, or
 * above it in a fraction or under a root) is no lower. Over a text-like base, such as 3 or (45.3) in a script, Typst
 * raises the exponent by a fixed part of the size only, so its baseline may be lower than that below the top of the base.
 */
function powerProblem(text: string, marks: Parted): string | null {
  const [bases, exponents] = [marks.filter((m) => m.part === "base"), marks.filter((m) => m.part === "exponent")];
  const [line, size] = [Math.max(...bases.flatMap((m) => m.ys)), sizeOf(bases)];
  const low = exponents.find((m) => !m.lines.every((y) => y <= line - POWER_RISE * size));
  if (low) return `with ${low.name} of the power "${text}" not above the line of its base`;
  const letters = exponents.filter((m) => m.baseline !== undefined).map((m) => m.baseline ?? 0);
  if (bases.some((m) => m.frame) && letters.length > 0 && Math.min(...letters) > topOf(bases) + SUPERSCRIPT_DROP_MAX * size + ROOM) return `with the exponent of the power "${text}" dropped below the top of its base`;
  return leftOf(exponents) < rightOf(bases) - ROOM ? `with the exponent of the power "${text}" not to the right of its base` : null;
}

/**
 * One thing on a line in a part: a mark, the marks of one text of the PDF, or a node whose parts the check places (with its
 * number). A text of glyphs on a line has that line.
 */
type Item = { name: string; node?: number; line?: number } & Placed;
/**
 * The line and the size of the glyphs of the base of a power that are in no smaller node, which the texts beside the power
 * stand on: over the drawings, on that line and in that size, with no difference.
 */
type BaseLine = { line: number; size: number };

/**
 * The first two things of one part that do not stand from left to right in the order of the notation: in the whole
 * notation, the top or the bottom of a fraction, the index of a root or what is under it, and the base or the exponent of
 * a power. Each thing ends at the right side of its last mark, and the next one starts at the left side of its first mark.
 * A text beside a power stands on the line of its base, in its size, so that it does not read as a part of the exponent.
 */
function orderProblem(asked: readonly Mark[], drawn: readonly Drawn[], bases: ReadonlyMap<number, BaseLine>): string | null {
  const runs = new Map<string, { where: string; items: Map<string, Item> }>();
  const texts = new Map<PdfInk, number>();
  asked.forEach((mark, i) => {
    const place = placeOf(drawn[i].inks);
    const ink = drawn[i].inks[0];
    if (!texts.has(ink)) texts.set(ink, texts.size);
    [null, ...mark.in].forEach((part, j) => {
      if (part && (part.part === "bar" || part.part === "sign" || part.part === "all")) return;
      const child = mark.in[j];
      const key = part ? `${part.node} ${part.part}` : "";
      const run = runs.get(key) ?? { where: part ? ` in the ${part.kind} "${part.text}"` : "", items: new Map<string, Item>() };
      runs.set(key, run);
      const [id, name] = child ? [`node ${child.node}`, child.text] : [`text ${texts.get(ink)}`, mark.mark];
      // The marks of one node or of one text of the PDF are one thing.
      const item = run.items.get(id);
      const line = child || !onLine(mark.mark, drawn[i].inks) ? undefined : place.ys[0];
      run.items.set(id, { ...place, name: item && !child ? item.name + name : name, node: child?.node, line: item && item.line !== line ? undefined : line, xs: [...(item?.xs ?? []), ...place.xs], size: Math.max(item?.size ?? 0, place.size) });
    });
  });
  for (const { where, items } of runs.values()) {
    const all = [...items.values()];
    for (let k = 1; k < all.length; k++) {
      const [before, after] = [all[k - 1], all[k]];
      if (leftOf([after]) < rightOf([before]) - ROOM) return `with "${after.name}" not to the right of "${before.name}"${where}`;
    }
    for (let k = 0; k < all.length; k++) {
      const base = bases.get(all[k].node ?? -1);
      const beside = base && [all[k - 1], all[k + 1]].find((b) => b?.line !== undefined && (Math.abs(b.line - base.line) > ROOM || Math.abs(b.size - base.size) > ROOM));
      if (beside) return `with "${beside.name}" not on the line of the power "${all[k].name}"${where}`;
    }
  }
  return null;
}

/**
 * Whether Typst sets a part as a node of its own that is not text-like (fragment/mod.rs of Typst): a stacked fraction, a
 * root, a power, a limit and an integral with its limits. A node of the notation that has one of them in it is not
 * text-like either.
 */
const isFrame = (part: Part) => part.kind === "fraction" || part.kind === "root" || part.kind === "power" || part.kind === "limit" || (part.kind === "integral" && part.bounded);

/**
 * Whether a tall sign is drawn as an extended shape of the MATH table, which is not text-like: from pieces, or by one of its
 * sizes (math-glyphs.ts). A bracket of a script is another glyph of the font, which is text-like.
 */
function isExtended(mark: string, inks: readonly PdfInk[]): boolean {
  if (!isTallSign(mark)) return false;
  const [ink] = inks;
  return inks.length > 1 || (ink?.kind === "text" && ink.glyphs === 1 && ink.prints !== undefined && TALL_SIGNS[mark].variants.includes(ink.prints[0]));
}

/** Whether a mark is one glyph on a line: not a stroke, and not a sign that Typst can make tall from pieces. */
const onLine = (mark: string, inks: readonly PdfInk[]) => mark !== BAR && !PIECES.has(mark) && inks.length === 1;

/**
 * The first node whose parts are not where a reader finds them: the top of each stacked fraction above its bar and the
 * bottom below it, the marks under the bar of a root below it, each bar level, of a width that Typst draws and reaching
 * across all of them and no further, the index of each root above the left of its sign, the exponent of each power above
 * its base and right of it, and the things of each part from left to right. The drawn marks are the same as the notation's.
 */
function placeProblem(asked: readonly Mark[], drawn: readonly Drawn[]): string | null {
  const nodes = new Map<number, { kind: Place["kind"]; text: string; marks: Parted }>();
  asked.forEach((mark, i) => {
    const place = placeOf(drawn[i].inks);
    mark.in.forEach((part, k) => {
      const node = nodes.get(part.node) ?? { kind: part.kind, text: part.text, marks: [] };
      const line = k === mark.in.length - 1 && onLine(mark.mark, drawn[i].inks) ? place.ys[0] : undefined;
      // The mark is not text-like in this node when it is in a smaller node that is not, or is an extended shape.
      const frame = mark.in.slice(k + 1).some(isFrame) || isExtended(mark.mark, drawn[i].inks);
      node.marks.push({ name: mark.mark === BAR ? "a bar" : `"${mark.mark}"`, part: part.part, line, baseline: onLine(mark.mark, drawn[i].inks) ? place.ys[0] : undefined, frame, ...place });
      nodes.set(part.node, node);
    });
  });
  const bases = new Map<number, BaseLine>();
  for (const [number, { kind, text, marks }] of nodes) {
    const problem = kind === "power" ? powerProblem(text, marks) : kind === "fraction" || kind === "root" ? barProblem(kind, text, marks) : null;
    if (problem) return problem;
    const base = marks.find((m) => m.part === "base" && m.line !== undefined);
    if (kind === "power" && base?.line !== undefined) bases.set(number, { line: base.line, size: base.size });
  }
  return orderProblem(asked, drawn, bases);
}

/**
 * What is wrong with a group of the PDF for its notation, as the end of a sentence that starts with the notation: other
 * marks, or parts of a fraction, a root or a power out of their places. Null when nothing is wrong.
 */
export function notationProblem(notation: Notation, inks: readonly PdfInk[], { size, style }: { size: number; style: MathStyle }): string | null {
  const [asked, drawn] = [marksOf(notation, [], style), drawnOf(inks)];
  if (drawn.map((m) => m.mark).join("\n") !== asked.map((m) => m.mark).join("\n")) return `as ${showMarks(drawn.map((m) => m.mark))} and it must draw ${showMarks(asked.map((m) => m.mark))}`;
  return sizeProblem(asked, drawn, size) ?? signedFractionProblem(asked, drawn)
    ?? placeProblem(asked, drawn) ?? signProblem(asked, drawn);
}

/**
 * What is wrong with the tall signs of a notation. A sign that Typst builds from pieces is the parts of its sign in the
 * pinned font (math-glyphs.ts), from the bottom up, each piece reaching the one below it with no gap; one part alone is a
 * sign that lost its other pieces. A sign of one glyph is otherwise taken by its name, like every other character. The two
 * brackets or bars of a pair are as tall as each other, round one place, and reach the ink of what is between them.
 */
function signProblem(asked: readonly Mark[], drawn: readonly Drawn[]): string | null {
  for (const { mark, inks } of drawn) {
    if (!isTallSign(mark)) continue;
    const prints = inks.map((ink) => (ink.kind === "text" && ink.glyphs === 1 ? ink.prints?.[0] : undefined));
    // A sign of one glyph that is a part of the sign and not one of its sizes is what is left of a sign of pieces.
    const sign = TALL_SIGNS[mark];
    if (inks.length === 1 && prints[0] !== undefined && sign.parts.some((p) => p.print === prints[0]) && !sign.variants.includes(prints[0])) return `with the pieces of "${mark}" not the parts of that sign`;
    if (inks.length < 2) continue;
    if (!prints.every((p) => p !== undefined) || !isAssembly(sign, prints)) return `with the pieces of "${mark}" not the parts of that sign`;
    // Typst draws the pieces from the bottom up.
    const places = inks.map((ink) => placeOf([ink]));
    const gap = places.findIndex((p, k) => k > 0 && bottomOf([p]) < topOf([places[k - 1]]) - ROOM);
    if (gap > 0) return `with a gap between pieces ${gap} and ${gap + 1} of "${mark}"`;
  }
  const pairs = new Map<number, number[]>();
  asked.forEach((m, i) => { if (m.pair !== undefined) pairs.set(m.pair, [...(pairs.get(m.pair) ?? []), i]); });
  for (const [open, close] of pairs.values()) {
    const [a, b] = [placeOf(drawn[open].inks), placeOf(drawn[close].inks)];
    const names = `"${asked[open].mark}" and "${asked[close].mark}"`;
    if (Math.abs(topOf([a]) - topOf([b])) > ROOM || Math.abs(bottomOf([a]) - bottomOf([b])) > ROOM) return `with ${names} not of one height`;
    const body = drawn.slice(open + 1, close).map((d) => placeOf(d.inks));
    const reach = REACH * a.size + ROOM;
    if (body.length > 0 && (topOf([a]) > topOf(body) + reach || bottomOf([a]) < bottomOf(body) - reach)) return `with ${names} shorter than what is between them`;
  }
  return null;
}

const isTallSign = (mark: string): mark is keyof typeof TALL_SIGNS => mark in TALL_SIGNS;

/**
 * How far the size of a character of the math font may be from the size of its style. Typst writes the size of a font as
 * a float of 32 bits: 0.7 of 16.5 points is 11.55 to within 0.000001 points.
 */
const SIZE_ROOM = 0.001;

/**
 * The first character that is not in the size of its style: the size of the role for a character on the line of the
 * notation, 0.7 of it in a script (an exponent, a limit) and 0.55 in the script of a script (the index of a root). Each
 * piece of a tall sign is in the size of the sign.
 */
function sizeProblem(asked: readonly Mark[], drawn: readonly Drawn[], size: number): string | null {
  for (const [i, { mark, style }] of asked.entries()) {
    const wanted = size * STYLE_SCALE[style];
    const wrong = drawn[i].inks.find((ink) => ink.kind === "text" && !(Math.abs(ink.size - wanted) <= SIZE_ROOM));
    if (wrong?.kind === "text") return `with "${mark}" in ${Math.round(wrong.size * 100) / 100} points where it must be ${Math.round(wanted * 100) / 100}`;
  }
  return null;
}
