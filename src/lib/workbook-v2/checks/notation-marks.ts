// What notation draws, as the PDF check reads it: each character of the math font and each stroke, in the order that the
// pinned Typst draws them. `page.typ` draws each kind of node with one fixed function, so the order follows from the nodes:
// a stacked fraction draws its top, its bottom and then its bar; a root draws its index, its sign, its bar and then what is
// under it; an attachment draws its base, then what is above it, then what is below it.
import { UNNAMED, type PdfInk } from "./pdf-file";
import { EPSILON } from "./rects";
import { notationText, type Notation, type Sign } from "../notation";

/** The mark of a stroke: the bar of a fraction or the top of a root. Every other mark is one character. */
export const BAR = "bar";

/** The signs that the math font draws with another character than the one of the node. */
const DRAWN_SIGN: Partial<Record<Sign, string>> = { "·": "⋅" };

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
 * fraction; the bar of a root or a mark under it; the base or the exponent of a power. Each such node has its own number,
 * also when one node object is in two places of the notation.
 */
type Place = { kind: "fraction"; part: "top" | "bottom" | "bar" } | { kind: "root"; part: "under" | "bar" } | { kind: "power"; part: "base" | "exponent" };
type Part = Place & { node: number; text: string };
interface Mark { mark: string; in: readonly Part[] }

/** The marks that the notation must draw, in their order, each with the nodes that it is a part of. */
function marksOf(n: Notation, around: readonly Part[], count = { nodes: 0 }): Mark[] {
  const all = (...parts: (Notation | string | null)[]) => parts.flatMap((p) => (p === null ? [] : typeof p === "string" ? plain(p).map((mark) => ({ mark, in: around })) : marksOf(p, around, count)));
  /** A function that gives the parts of this node, which gets its number here. */
  const parts = () => {
    const node = count.nodes++;
    return (place: Place): Part[] => [...around, { ...place, node, text: notationText(n) }];
  };
  const stacked = (top: Notation, bottom: Notation): Mark[] => {
    const of = parts();
    return [...marksOf(top, of({ kind: "fraction", part: "top" }), count), ...marksOf(bottom, of({ kind: "fraction", part: "bottom" }), count), { mark: BAR, in: of({ kind: "fraction", part: "bar" }) }];
  };
  switch (n.kind) {
    case "num": return all(n.text);
    case "var": return all(n.name);
    case "sign": return all(DRAWN_SIGN[n.sign] ?? n.sign);
    case "row": return all(...n.items);
    case "group": return all("(", n.body, ")");
    case "frac": return n.form === "inline" ? all(n.num, "/", n.den) : stacked(n.num, n.den);
    case "mixed": return [...all(n.whole), ...stacked(n.num, n.den)];
    case "power": {
      const of = parts();
      return [...marksOf(n.base, of({ kind: "power", part: "base" }), count), ...marksOf(n.exponent, of({ kind: "power", part: "exponent" }), count)];
    }
    case "root": {
      const of = parts();
      return [...all(n.index, "√"), { mark: BAR, in: of({ kind: "root", part: "bar" }) }, ...marksOf(n.radicand, of({ kind: "root", part: "under" }), count)];
    }
    case "abs": return all("|", n.body, "|");
    case "apply": return all(n.name, "(", ...n.args.flatMap((arg, i) => (i === 0 ? [arg] : [",", arg])), ")");
    case "limit": return all("lim", n.variable, "→", n.to, n.body);
    case "integral": return all("∫", n.upper, n.lower, n.body, "d", n.variable);
  }
}

/** The marks that the notation must draw, in their order. */
export const notationMarks = (n: Notation): string[] => marksOf(n, []).map((m) => m.mark);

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
 * How far a mark under a bar may stand past an end of the bar, and how far the two ends of a bar may stand from one line,
 * in points. Typst ends the bar of a fraction or a root where the widest part under it ends, and draws it level; over
 * some 2,100 drawings with 3,000 bars, the numbers of the PDF put that part less than 0.0001 points past an end, and the
 * two ends of each bar on exactly one line.
 */
const BAR_ROOM = 0.01;
/**
 * How far the line of each mark of an exponent stands above the lowest line of its base at the least, as a part of the
 * size of the base. Over the same drawings, Typst put the lowest mark of an exponent 0.12 of that size above the base at
 * the least (0.79 points for the smallest base), so this is far under it and far above rounding.
 */
const POWER_RISE = 0.03;

/**
 * The lines that letters stand on, the left and right ends and the size of the letters, of the inks of one mark. A stroke
 * stands where it is drawn, and has no size.
 */
function placeOf(inks: readonly PdfInk[]): { ys: number[]; xs: number[]; size: number } {
  const each = inks.map((ink) => (ink.kind === "line" ? { ys: [ink.from.y, ink.to.y], xs: [ink.from.x, ink.to.x], size: 0 } : ink.kind === "text" ? { ys: [ink.y], xs: [ink.x, ink.x + ink.w], size: ink.size } : { ys: [], xs: [], size: 0 }));
  return { ys: each.flatMap((p) => p.ys), xs: each.flatMap((p) => p.xs), size: Math.max(0, ...each.map((p) => p.size)) };
}

/** The marks of one node in their parts, with their places. */
type Parted = ({ name: string; part: Part["part"] } & ReturnType<typeof placeOf>)[];

/** What is wrong with the bar of a fraction or a root and the marks above and below it. */
function barProblem(kind: "fraction" | "root", text: string, marks: Parted): string | null {
  const bar = marks.find((m) => m.part === "bar");
  if (!bar) return null;
  const node = `the ${kind} "${text}"`;
  if (Math.abs(bar.ys[0] - bar.ys[1]) > BAR_ROOM) return `with the bar of ${node} not level`;
  const [line, left, right] = [bar.ys[0], Math.min(...bar.xs), Math.max(...bar.xs)];
  for (const { name, part, ys, xs } of marks) {
    if (part === "bar") continue;
    if (!ys.every((y) => (part === "top" ? y < line : y > line))) return `with ${name} of ${node} on the wrong side of its bar`;
    if (!xs.every((x) => x >= left - BAR_ROOM && x <= right + BAR_ROOM)) return `with the bar of ${node} too short to reach across ${name}`;
  }
  return null;
}

/** What is wrong with a power: each mark of its exponent stands clearly above the lowest line of its base. */
function powerProblem(text: string, marks: Parted): string | null {
  const bases = marks.filter((m) => m.part === "base");
  const [line, size] = [Math.max(...bases.flatMap((m) => m.ys)), Math.max(...bases.map((m) => m.size))];
  const low = marks.find((m) => m.part === "exponent" && !m.ys.every((y) => y <= line - POWER_RISE * size));
  return low ? `with ${low.name} of the power "${text}" not above the line of its base` : null;
}

/**
 * The first node whose parts are not where a reader finds them: the top of each stacked fraction above its bar and the
 * bottom below it, the marks under the bar of a root below it, each bar level and reaching across all of them, and the
 * exponent of each power above its base. The drawn marks are the same as the notation's.
 */
function placeProblem(asked: readonly Mark[], drawn: readonly Drawn[]): string | null {
  const nodes = new Map<number, { kind: Place["kind"]; text: string; marks: Parted }>();
  asked.forEach((mark, i) => {
    const place = placeOf(drawn[i].inks);
    for (const part of mark.in) {
      const node = nodes.get(part.node) ?? { kind: part.kind, text: part.text, marks: [] };
      node.marks.push({ name: mark.mark === BAR ? "a bar" : `"${mark.mark}"`, part: part.part, ...place });
      nodes.set(part.node, node);
    }
  });
  for (const { kind, text, marks } of nodes.values()) {
    const problem = kind === "power" ? powerProblem(text, marks) : barProblem(kind, text, marks);
    if (problem) return problem;
  }
  return null;
}

/**
 * What is wrong with a group of the PDF for its notation, as the end of a sentence that starts with the notation: other
 * marks, or parts of a fraction, a root or a power out of their places. Null when nothing is wrong.
 */
export function notationProblem(notation: Notation, inks: readonly PdfInk[]): string | null {
  const [asked, drawn] = [marksOf(notation, []), drawnOf(inks)];
  if (drawn.map((m) => m.mark).join("\n") !== asked.map((m) => m.mark).join("\n")) return `as ${showMarks(drawn.map((m) => m.mark))} and it must draw ${showMarks(asked.map((m) => m.mark))}`;
  return placeProblem(asked, drawn);
}
