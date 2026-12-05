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
 * Where a mark stands in each stacked fraction around it: in its top, in its bottom, or as its bar. Each fraction has its
 * own number, also when one node object is in two places of the notation.
 */
interface Part { fraction: number; text: string; part: "top" | "bottom" | "bar" }
interface Mark { mark: string; in: readonly Part[] }

/** The marks that the notation must draw, in their order, each with the stacked fractions that it is a part of. */
function marksOf(n: Notation, around: readonly Part[], count = { fractions: 0 }): Mark[] {
  const all = (...parts: (Notation | string | null)[]) => parts.flatMap((p) => (p === null ? [] : typeof p === "string" ? plain(p).map((mark) => ({ mark, in: around })) : marksOf(p, around, count)));
  /** A stacked fraction: its top, its bottom and its bar, each marked as that part of it. */
  const stacked = (top: Notation, bottom: Notation): Mark[] => {
    const of = (part: Part["part"]): Part[] => [...around, { fraction: count.fractions, text: notationText(n), part }];
    count.fractions++;
    const [atTop, atBottom, atBar] = [of("top"), of("bottom"), of("bar")];
    return [...marksOf(top, atTop, count), ...marksOf(bottom, atBottom, count), { mark: BAR, in: atBar }];
  };
  switch (n.kind) {
    case "num": return all(n.text);
    case "var": return all(n.name);
    case "sign": return all(DRAWN_SIGN[n.sign] ?? n.sign);
    case "row": return all(...n.items);
    case "group": return all("(", n.body, ")");
    case "frac": return n.form === "inline" ? all(n.num, "/", n.den) : stacked(n.num, n.den);
    case "mixed": return [...all(n.whole), ...stacked(n.num, n.den)];
    case "power": return all(n.base, n.exponent);
    case "root": return [...all(n.index, "√"), { mark: BAR, in: around }, ...all(n.radicand)];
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

/** The marks that a group of the PDF draws, in their order, each with its ink. The pieces of one tall sign are one mark. */
function drawnOf(inks: readonly PdfInk[]): { mark: string; ink: PdfInk }[] {
  const marks: { mark: string; ink: PdfInk }[] = [];
  // The first and the last piece of the tall sign that the next text may go on.
  let sign: { first: TextInk; last: TextInk } | null = null;
  for (const ink of inks) {
    if (ink.kind === "text" && sign && isPiece(sign.first, sign.last, ink)) {
      sign.last = ink;
      continue;
    }
    if (ink.kind === "line") marks.push({ mark: BAR, ink });
    else if (ink.kind === "text") marks.push(...plain(ink.text).map((mark) => ({ mark, ink })));
    sign = ink.kind === "text" && ink.glyphs === 1 && PIECES.has(ink.text) ? { first: ink, last: ink } : null;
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
 * How far a mark of a fraction may stand past an end of its bar, in points. Typst ends the bar where its widest part ends,
 * and the numbers of the PDF put that part less than 0.0001 points past it (measured over some 1,900 drawings).
 */
const BAR_ROOM = 0.01;

/** The line that letters stand on, and the left and right ends, of the ink of one mark. A stroke stands where it is drawn. */
function placeOf(ink: PdfInk): { ys: number[]; xs: number[] } {
  if (ink.kind === "line") return { ys: [ink.from.y, ink.to.y], xs: [ink.from.x, ink.to.x] };
  return ink.kind === "text" ? { ys: [ink.y], xs: [ink.x, ink.x + ink.w] } : { ys: [], xs: [] };
}

/**
 * The first stacked fraction whose parts are not where a reader finds them: each mark of its top stands above the line of
 * its bar, each mark of its bottom below it, and the bar reaches across both. The marks are the same as the notation's.
 */
function fractionProblem(asked: readonly Mark[], drawn: readonly { mark: string; ink: PdfInk }[]): string | null {
  for (const [i, { in: parts }] of asked.entries()) {
    const bar = parts[parts.length - 1];
    if (bar?.part !== "bar") continue;
    const { ys, xs } = placeOf(drawn[i].ink);
    const [line, left, right] = [(ys[0] + ys[1]) / 2, Math.min(...xs), Math.max(...xs)];
    const fraction = `the fraction "${bar.text}"`;
    for (const [k, mark] of asked.entries()) {
      const part = mark.in.find((p) => p.fraction === bar.fraction && p.part !== "bar")?.part;
      if (!part) continue;
      const place = placeOf(drawn[k].ink);
      const name = mark.mark === BAR ? "a bar" : `"${mark.mark}"`;
      if (!place.ys.every((y) => (part === "top" ? y < line : y > line))) return `with ${name} of ${fraction} on the wrong side of its bar`;
      if (!place.xs.every((x) => x >= left - BAR_ROOM && x <= right + BAR_ROOM)) return `with the bar of ${fraction} too short to reach across ${name}`;
    }
  }
  return null;
}

/**
 * What is wrong with a group of the PDF for its notation, as the end of a sentence that starts with the notation: other
 * marks, or a stacked fraction whose parts are not in their places. Null when nothing is wrong.
 */
export function notationProblem(notation: Notation, inks: readonly PdfInk[]): string | null {
  const [asked, drawn] = [marksOf(notation, []), drawnOf(inks)];
  if (drawn.map((m) => m.mark).join("\n") !== asked.map((m) => m.mark).join("\n")) return `as ${showMarks(drawn.map((m) => m.mark))} and it must draw ${showMarks(asked.map((m) => m.mark))}`;
  return fractionProblem(asked, drawn);
}
