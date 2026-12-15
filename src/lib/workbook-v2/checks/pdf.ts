// The printer gets the PDF, and the page images come from another run of the typesetter. So the PDF is read back too: each
// page must draw the inks of the model, at their places and in their order, and nothing else. Each text must be in the
// font file, the size and the grey of its role in the type table; notation is in the math font, the grey of its role, and
// the size of its role (or of its script, for an exponent or the index of a root);
// every line and outline is black, and a fill is in the grey of its colour.
import type { DrawnText, Ink, Notation, PageModel, Rect } from "../contract";
import { FONT_FILES, isTypeRole, TEXT_INKS, TYPE_ROLES, type TypeRoleName } from "../type-roles";
import { DISPLAY, inkLine, notationProblem, TEXT, type MathStyle } from "./notation-marks";
import { readPdf, type PdfInk, type PdfPage } from "./pdf-file";
import { EPSILON, near } from "./rects";
import { INK_GREYS } from "../line-graph";
import type { PlacedTexts } from "./texts";

/** The family and the weight of each font file of the type table, by the name that the PDF gives it. */
const FONTS: Readonly<Record<string, { family: string; weight: number }>> = FONT_FILES;
const BLACK = 0;
/** How far a grey of the PDF may be from the grey of its role: Typst writes it as a float with 9 digits. */
const GREY_ROOM = 1e-6;
const PAPER_WHITE = 1;
/**
 * How far the width of a text in the PDF may be from the width that Typst measures. Typst writes the width of each letter
 * (in thousandths of the size) and each move as a float of 32 bits, to the nearest. Below 1024 such a float is at most
 * 0.000061 thousandths off, so each letter is off by at most twice that, in thousandths of the size. The sums of floats of
 * 64 bits add a little more, for each text.
 */
const WIDTH_ROOM = { perLetter: 2 * 2 ** -14 / 1000, fixed: 1e-6 };

const show = (n: number) => Math.round(n * 100) / 100;
const at = ({ x, y, w, h }: Rect) => `at (${show(x)}, ${show(y)}, ${show(w)} by ${show(h)})`;
const same = (a: Rect, b: Rect) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

/** What a page must draw: the shapes of the model, and the texts where the typesetter reports them. */
type Wanted =
  | { kind: "fill"; rect: Rect; grey: number; radius: number }
  | { kind: "outline"; rect: Rect; grey: number; width: number; radius: number; dash: readonly number[] }
  | { kind: "text"; drawn: DrawnText; role: TypeRoleName }
  | { kind: "math"; drawn: DrawnText; notation: Notation; role: TypeRoleName; style: MathStyle };
type Shown = { kind: "fill"; rect: Rect; radius: number } | { kind: "outline"; rect: Rect; width: number; radius: number; dash: readonly number[] } | { kind: "text"; x: number; y: number; text: string; family: string; size: number; weight: number };

/** A wanted text is in the font of its role, at the size of its role. */
function shownText({ start, text }: DrawnText, role: TypeRoleName): Shown {
  const style = isTypeRole(role) ? { size: TYPE_ROLES[role].size, ...FONTS[TYPE_ROLES[role].font] } : { size: Number.NaN, family: role, weight: Number.NaN };
  return { kind: "text", x: start.x, y: start.y, text, ...style };
}
const shownWanted = (wanted: Exclude<Wanted, { kind: "math" }>): Shown => (wanted.kind === "text" ? shownText(wanted.drawn, wanted.role) : wanted.kind === "fill" ? { kind: "fill", rect: wanted.rect, radius: wanted.radius } : { kind: "outline", rect: wanted.rect, width: wanted.width, radius: wanted.radius, dash: wanted.dash });
/** The grey of an ink colour as the PDF writes it, from 0 (black) to 1 (paper). */
const pdfGrey = (color: string) => (INK_GREYS[color] ?? Number.NaN) / 255;
/** The model gives the outer radius of an outline; the PDF draws the middle of its line, half its width further in. */
const shownInk = (ink: Exclude<PdfInk, { kind: "line" }>): Shown => {
  if (ink.kind === "text") return { ...ink, ...(FONTS[ink.font] ?? { family: ink.font, weight: Number.NaN }) };
  return ink.kind === "outline" && ink.radius > 0 ? { ...ink, radius: ink.radius + ink.width / 2 } : ink;
};
/** The grey that an ink must have: the one of its role for a text or notation, and the one of its colour for a fill or an outline. */
const greyOf = (wanted: Wanted): number => {
  if (wanted.kind === "fill" || wanted.kind === "outline") return wanted.grey;
  return isTypeRole(wanted.role) ? TEXT_INKS[TYPE_ROLES[wanted.role].ink] / 255 : Number.NaN;
};

/** The font that draws notation, and nothing else. */
const MATH_FONT = "STIXTwoMath";

/** The box that notation reports: its whole ink, from where it starts on its line. */
const mathBox = ({ start, natural: { w, above, below } }: DrawnText): Rect => ({ x: start.x, y: start.y - above, w, h: above + below });

type Point = { x: number; y: number };

/**
 * The corners of the paint of a straight stroke: its ends, moved half its width to each side. The reader refuses a PDF that
 * sets the ends of its lines ("J"), so each stroke has flat ends that stop where it does.
 */
function strokeCorners({ from, to, width }: Extract<PdfInk, { kind: "line" }>): Point[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length === 0) return [from];
  const side = { x: ((from.y - to.y) / length) * (width / 2), y: ((to.x - from.x) / length) * (width / 2) };
  return [from, to].flatMap((p) => [{ x: p.x + side.x, y: p.y + side.y }, { x: p.x - side.x, y: p.y - side.y }]);
}

/** Whether one ink of the PDF is a part of notation inside its box: a letter of the math font, or a stroke of a bar. */
function inMath(ink: PdfInk, box: Rect): boolean {
  const inside = ({ x, y }: Point) => x >= box.x - EPSILON && x <= box.x + box.w + EPSILON && y >= box.y - EPSILON && y <= box.y + box.h + EPSILON;
  // All the paint of a stroke is inside the box, not only the line along its middle.
  if (ink.kind === "line") return strokeCorners(ink).every(inside);
  // A letter or digit by its baseline, a sign by the axis in the middle of its ink.
  if (ink.kind !== "text" || !ink.font.startsWith(MATH_FONT)) return false;
  const y = inkLine(ink);
  return inside({ x: ink.x, y }) && inside({ x: ink.x + ink.w, y });
}

/**
 * The first glyph of notation that paints outside the box that Typst reports round its ink, or paints nothing. The reader
 * gives where each glyph of the math font paints from its outline in the embedded font. Typst measures each glyph by the
 * whole units of its outline, so the box may be one unit of the font inside the ink at each side: 0.001 of the size.
 */
function paintProblem(inks: readonly PdfInk[], box: Rect): string | null {
  for (const ink of inks) {
    if (ink.kind !== "text") continue;
    if (!ink.paint || ink.paint.length !== ink.glyphs) return `with "${ink.text}" whose ink it does not give`;
    const room = EPSILON + ink.size / 1000;
    for (const paint of ink.paint) {
      if (!paint) return `with "${ink.text}" that paints nothing`;
      if (paint.top < box.y - room) return `with "${ink.text}" painted ${show(box.y - paint.top)} points above its box ${at(box)}`;
      if (paint.bottom > box.y + box.h + room) return `with "${ink.text}" painted ${show(paint.bottom - box.y - box.h)} points below its box ${at(box)}`;
    }
  }
  return null;
}

function name(ink: Shown | undefined): string {
  if (!ink) return "nothing";
  const round = (r: number) => (r > 0 ? ` with round corners of ${show(r)}` : "");
  if (ink.kind === "fill") return `a fill ${at(ink.rect)}${round(ink.radius)}`;
  if (ink.kind === "outline") return `${ink.dash.length > 0 ? `a dashed outline (${ink.dash.map(show).join(", ")})` : "an outline"} of ${show(ink.width)} ${at(ink.rect)}${round(ink.radius)}`;
  return `the text "${ink.text}" at (${show(ink.x)}, ${show(ink.y)}) in ${ink.family} of ${show(ink.size)} points and weight ${ink.weight}`;
}

function matches(a: Shown, b: Shown): boolean {
  // A round corner is drawn only where the model has one, with its radius.
  if (a.kind === "fill") return b.kind === "fill" && same(a.rect, b.rect) && near(a.radius, b.radius);
  // An outline is dashed only where the model dashes it, with its dashes and gaps.
  if (a.kind === "outline") return b.kind === "outline" && same(a.rect, b.rect) && near(a.width, b.width) && near(a.radius, b.radius) && a.dash.length === b.dash.length && a.dash.every((n, i) => near(n, b.dash[i]));
  return b.kind === "text" && a.text === b.text && near(a.x, b.x) && near(a.y, b.y) && a.family === b.family && near(a.size, b.size) && a.weight === b.weight;
}

function pageProblem(page: PageModel, wanted: readonly Wanted[], pdf: PdfPage): string | null {
  if (!near(pdf.size.w, page.size.w) || !near(pdf.size.h, page.size.h)) return `the page of the PDF is ${show(pdf.size.w)} by ${show(pdf.size.h)} points and must be ${page.size.w} by ${page.size.h}`;
  const [paper, ...inks] = pdf.ink;
  if (paper?.kind !== "fill" || paper.grey !== PAPER_WHITE || !same(paper.rect, { x: 0, y: 0, ...page.size })) return "the paper of the PDF is not white";
  let i = 0;
  for (const model of wanted) {
    if (model.kind === "math") {
      // Notation is many letters and strokes: all of them in the math font and in the grey of its role, inside the box that was measured.
      const box = mathBox(model.drawn);
      const first = i;
      for (; i < inks.length && inMath(inks[i], box); i++) if (!(Math.abs(inks[i].grey - greyOf(model)) <= GREY_ROOM)) return `the PDF draws the notation "${model.drawn.text}" in the grey ${inks[i].grey}, and its role "${model.role}" has ${show(greyOf(model))}`;
      if (i === first) return `the PDF draws ${inkName(inks[i])} and the model has the notation "${model.drawn.text}" ${at(box)}`;
      // And they are the characters and strokes of the nodes of the model, in the order that Typst draws them, with the parts
      // of each stacked fraction on their sides of its bar.
      // The size of each character is the size of its role, or the size of its script below it.
      // And the ink of each of its glyphs is inside the box, not only its baseline.
      const problem = notationProblem(model.notation, inks.slice(first, i), { size: isTypeRole(model.role) ? TYPE_ROLES[model.role].size : Number.NaN, style: model.style }) ?? paintProblem(inks.slice(first, i), box);
      if (problem) return `the PDF draws the notation "${model.drawn.text}" ${problem}`;
      continue;
    }
    const ink = inks[i++];
    if (ink?.kind === "line") return `the PDF draws a line that is not part of notation and the model has ${name(shownWanted(model))}`;
    const [drawn, asked] = [ink && shownInk(ink), shownWanted(model)];
    if (!drawn || !asked || !matches(drawn, asked)) return `the PDF draws ${name(drawn)} and the model has ${name(asked)}`;
    if (!(Math.abs(ink.grey - greyOf(model)) <= GREY_ROOM)) return `the PDF draws ${ink.kind === "text" ? `the text "${ink.text}"` : name(drawn)} in the grey ${ink.grey}, and ${model.kind === "text" ? `its role "${model.role}" has ${show(greyOf(model))}` : greyOf(model) === BLACK ? "it must be black" : `its colour has ${show(greyOf(model))}`}`;
    if (ink.kind === "text" && model.kind === "text" && !(Math.abs(ink.w - model.drawn.natural.w) <= ink.glyphs * ink.size * WIDTH_ROOM.perLetter + WIDTH_ROOM.fixed)) return `the PDF draws the text "${ink.text}" ${show(ink.w)} points wide and it wants ${show(model.drawn.natural.w)}`;
  }
  return i < inks.length ? `the PDF draws ${inkName(inks[i])} and the model has nothing` : null;
}

const inkName = (ink: PdfInk | undefined): string => (ink?.kind === "line" ? "a line" : name(ink && shownInk(ink)));

/**
 * What each page must draw. A text that was not reported is a problem of `checkTexts`, and here it is not drawn. Notation
 * comes from the nodes of the model (its math ink or its flow token), never from the report: two notations can have one text.
 * A piece of a flow has the role of its flow, or the role of its token when the token has one (the bold "Note:").
 */
function wantedInk(pages: readonly PageModel[], { texts, flows, maths }: PlacedTexts): Wanted[][] {
  const reported = new Map<Ink, Wanted[]>();
  for (const { ink, drawn } of texts) reported.set(ink, [{ kind: "text", drawn, role: ink.role }]);
  for (const { ink, pieces } of flows) reported.set(ink, pieces.map(({ token, drawn }): Wanted => (token.notation ? { kind: "math", drawn, notation: token.notation, role: ink.role, style: TEXT } : { kind: "text", drawn, role: token.role ?? ink.role })));
  for (const { ink, drawn } of maths) reported.set(ink, [{ kind: "math", drawn, notation: ink.notation, role: ink.role, style: DISPLAY }]);
  return pages.map((page) => page.regions.flatMap((r) => r.ink).flatMap((ink): Wanted[] => (ink.kind === "fill" ? [{ kind: "fill", rect: ink.rect, grey: pdfGrey(ink.color), radius: ink.radius ?? 0 }] : ink.kind === "outline" ? [{ kind: "outline", rect: ink.rect, grey: pdfGrey(ink.color), width: ink.width, radius: ink.radius ?? 0, dash: ink.dash ?? [] }] : reported.get(ink) ?? [])));
}

/** Where the PDF is not what the model says, in plain words. `placed` is what the typesetter reports of its texts. */
export function checkPdf(pages: readonly PageModel[], placed: PlacedTexts, pdf: Uint8Array): string[] {
  const read = readPdf(pdf);
  return typeof read === "string" ? [`The PDF ${read}.`] : checkPdfPages(pages, placed, read);
}

/** The same for the pages as the reader gives them, so that a test can change what a page draws. */
export function checkPdfPages(pages: readonly PageModel[], placed: PlacedTexts, read: readonly PdfPage[]): string[] {
  if (read.length !== pages.length) return [`The PDF has ${read.length} pages and the book has ${pages.length}.`];
  const wanted = wantedInk(pages, placed);
  return pages.flatMap((page, i) => {
    const problem = pageProblem(page, wanted[i], read[i]);
    return problem ? [`Page ${page.page}: ${problem}.`] : [];
  });
}
