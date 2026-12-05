// What notation draws, as the PDF check reads it: each character of the math font and each stroke, in the order that the
// pinned Typst draws them. `page.typ` draws each kind of node with one fixed function, so the order follows from the nodes:
// a stacked fraction draws its top, its bottom and then its bar; a root draws its index, its sign, its bar and then what is
// under it; an attachment draws its base, then what is above it, then what is below it.
import type { PdfInk } from "./pdf-file";
import { EPSILON } from "./rects";
import type { Notation, Sign } from "../notation";

/** The mark of a stroke: the bar of a fraction or the top of a root. Every other mark is one character. */
export const BAR = "bar";

/** The signs that the math font draws with another character than the one of the node. */
const DRAWN_SIGN: Partial<Record<Sign, string>> = { "·": "⋅" };

/**
 * One character as plain text. The math font draws letters as their italic forms (U+1D400 and on, and U+210E for h), which
 * the compatibility form of Unicode gives back as the plain letters.
 */
const plain = (text: string): string[] => [...text.normalize("NFKC")].filter((c) => c.trim() !== "");

/** The marks that the notation must draw, in their order. */
export function notationMarks(n: Notation): string[] {
  const all = (...parts: (Notation | string | null)[]) => parts.flatMap((p) => (p === null ? [] : typeof p === "string" ? (p === BAR ? [BAR] : plain(p)) : notationMarks(p)));
  switch (n.kind) {
    case "num": return plain(n.text);
    case "var": return plain(n.name);
    case "sign": return plain(DRAWN_SIGN[n.sign] ?? n.sign);
    case "row": return all(...n.items);
    case "group": return all("(", n.body, ")");
    case "frac": return n.form === "inline" ? all(n.num, "/", n.den) : all(n.num, n.den, BAR);
    case "mixed": return all(n.whole, n.num, n.den, BAR);
    case "power": return all(n.base, n.exponent);
    case "root": return all(n.index, "√", BAR, n.radicand);
    case "abs": return all("|", n.body, "|");
    case "apply": return all(n.name, "(", ...n.args.flatMap((arg, i) => (i === 0 ? [arg] : [",", arg])), ")");
    case "limit": return all("lim", n.variable, "→", n.to, n.body);
    case "integral": return all("∫", n.upper, n.lower, n.body, "d", n.variable);
  }
}

/** Signs that Typst makes taller by drawing pieces of them, one above the other, at one place on the line. */
const PIECES = new Set(["|", "(", ")"]);

/** The marks that a group of the PDF draws, in their order. The pieces of one tall sign are one mark. */
export function drawnMarks(inks: readonly PdfInk[]): string[] {
  const marks: string[] = [];
  let before: PdfInk | null = null;
  for (const ink of inks) {
    if (ink.kind === "line") marks.push(BAR);
    else if (ink.kind === "text") {
      const piece = before?.kind === "text" && PIECES.has(ink.text) && before.text === ink.text && Math.abs(before.x - ink.x) <= EPSILON && before.size === ink.size && before.y !== ink.y;
      if (!piece) marks.push(...plain(ink.text));
    }
    before = ink;
  }
  return marks;
}

/** The marks for a message, in their order: each character in quotes, and each stroke as "a bar". */
export function showMarks(marks: readonly string[]): string {
  const parts = marks.map((m) => (m === BAR ? "a bar" : `"${m}"`));
  if (parts.length === 0) return "nothing";
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
