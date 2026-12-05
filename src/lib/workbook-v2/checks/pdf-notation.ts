// The pinned Typst writes notation in frame order. Compare that order with the model, independently of the notation
// reported by Typst. A bar has no text of its own, so it must be checked along with the glyphs it belongs to.
import { NAMED_FUNCTIONS, type Notation, type Sign } from "../notation";
import type { PdfInk, PdfMathGlyph } from "./pdf-file";
import { EPSILON, near } from "./rects";

type Stroke = Extract<PdfInk, { kind: "line" }>;
type Glyph = PdfMathGlyph & { kind: "glyph" };
type Mark = Glyph | Stroke;

// From the pinned STIX Two Math MATH and hmtx tables. A vertically assembled sign is written from bottom to top.
// The top and bottom pieces have the same advance width. Extenders, when present, repeat one CID between them.
const ASSEMBLIES = {
  "(": { width: 484, bottomGap: 1173, extenderGap: 1153, endsMatch: false },
  ")": { width: 484, bottomGap: 1173, extenderGap: 1153, endsMatch: false },
  "√": { width: 1212, bottomGap: 1810, extenderGap: 551, endsMatch: false },
  "|": { width: 267, bottomGap: 827, extenderGap: 827, endsMatch: true },
} as const;

type Delimiter = keyof typeof ASSEMBLIES;

const ITALIC_GREEK = new Map([["α", "𝛼"], ["β", "𝛽"], ["θ", "𝜃"], ["π", "𝜋"]]);
const mathItalic = (letter: string): string => {
  const code = letter.charCodeAt(0);
  if (letter === "h") return "ℎ";
  if (code >= 65 && code <= 90) return String.fromCodePoint(0x1d434 + code - 65);
  if (code >= 97 && code <= 122) return String.fromCodePoint(0x1d44e + code - 97);
  return ITALIC_GREEK.get(letter) ?? letter;
};
const pdfSign = (sign: Sign): string => sign === "·" ? "⋅" : sign;
const top = (mark: Mark) => mark.kind === "glyph" ? mark.y : mark.from.y - mark.width / 2;
const bottom = (mark: Mark) => mark.kind === "glyph" ? mark.y : mark.from.y + mark.width / 2;
const across = (bar: Stroke, mark: Mark): boolean => {
  const center = mark.kind === "glyph" ? mark.x + mark.width * mark.size / 2000 : (mark.from.x + mark.to.x) / 2;
  return center >= bar.from.x - EPSILON && center <= bar.to.x + EPSILON;
};

/** Checks the characters, the strokes and the placement of the two parts around each fraction bar. */
export function matchesNotation(notation: Notation, ink: readonly PdfInk[]): boolean {
  const marks: Mark[] = ink.flatMap((part): Mark[] => {
    if (part.kind === "line") return [part];
    if (part.kind !== "text") return [];
    return (part.mathGlyphs ?? []).map((glyph) => ({ kind: "glyph", ...glyph }));
  });
  let next = 0;

  const glyphs = (text: string): boolean => [...text].every((character) => {
    const mark = marks[next++];
    return mark?.kind === "glyph" && mark.text === character;
  });
  const horizontal = (): Stroke | undefined => {
    const mark = marks[next++];
    if (mark?.kind === "line" && near(mark.from.y, mark.to.y) && mark.to.x - mark.from.x > EPSILON && mark.width > 0) return mark;
  };
  const delimiter = (text: Delimiter): boolean => {
    const first = marks[next++];
    if (first?.kind !== "glyph" || first.text !== text) return false;
    const assembly = ASSEMBLIES[text];
    if (!near(first.width, assembly.width)) return true;
    // A plain absolute-value line uses the same glyph as its assembly. Adjacent, independent delimiters sit at
    // different x coordinates. In an assembly the pieces share a column and meet without a gap.
    const pieces = [first];
    for (;;) {
      const piece = marks[next];
      if (piece?.kind !== "glyph" || !near(piece.x, first.x) || !near(piece.size, first.size)
        || !near(piece.width, assembly.width) || (piece.text !== null && piece.text !== text)) break;
      const gap = pieces[pieces.length - 1].y - piece.y;
      const maxGap = (pieces.length === 1 ? assembly.bottomGap : assembly.extenderGap) * first.size / 1000;
      if (!(gap > 0 && gap <= maxGap + EPSILON)) return false;
      pieces.push(piece);
      next++;
    }
    if (pieces.length === 1) return assembly.endsMatch;
    const end = pieces[pieces.length - 1].code;
    const extenders = pieces.slice(1, -1);
    if (assembly.endsMatch) return pieces.every((piece) => piece.code === first.code);
    return end !== first.code && extenders.every(({ code }) => code !== first.code && code !== end && code === extenders[0].code);
  };
  const fraction = (num: Notation, den: Notation): boolean => {
    const start = next;
    if (!read(num)) return false;
    const split = next;
    if (!read(den)) return false;
    const end = next;
    const bar = horizontal();
    return bar !== undefined
      && marks.slice(start, split).every((mark) => bottom(mark) < top(bar) + EPSILON && across(bar, mark))
      && marks.slice(split, end).every((mark) => top(mark) > bottom(bar) - EPSILON && across(bar, mark));
  };

  function read(node: Notation): boolean {
    switch (node.kind) {
      case "num": return glyphs(node.text);
      case "var": return glyphs(mathItalic(node.name));
      case "sign": return glyphs(pdfSign(node.sign));
      case "row": return node.items.every(read);
      case "group": return delimiter("(") && read(node.body) && delimiter(")");
      case "abs": return delimiter("|") && read(node.body) && delimiter("|");
      case "frac": return node.form === "inline"
        ? read(node.num) && glyphs("/") && read(node.den)
        : fraction(node.num, node.den);
      case "mixed": return read(node.whole) && fraction(node.num, node.den);
      case "power": return read(node.base) && read(node.exponent);
      case "root": {
        if ((node.index && !read(node.index)) || !delimiter("√")) return false;
        const bar = horizontal();
        const start = next;
        return bar !== undefined && read(node.radicand)
          && marks.slice(start, next).every((mark) => top(mark) > bottom(bar) - EPSILON && across(bar, mark));
      }
      case "apply": {
        const name = NAMED_FUNCTIONS.some((fn) => fn === node.name) ? node.name : mathItalic(node.name);
        return glyphs(name) && delimiter("(")
          && node.args.every((arg, i) => (i === 0 || glyphs(",")) && read(arg))
          && delimiter(")");
      }
      case "limit": return glyphs("lim") && read(node.variable) && glyphs("→") && read(node.to) && read(node.body);
      case "integral": return glyphs("∫") && (!node.upper || read(node.upper)) && (!node.lower || read(node.lower))
        && read(node.body) && glyphs("d") && read(node.variable);
    }
  }

  return read(notation) && next === marks.length;
}
