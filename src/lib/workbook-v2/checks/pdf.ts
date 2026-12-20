import type { DrawnText, Ink, Notation, PageModel, Rect } from "../contract";
import { FONT_FILES, isTypeRole, TEXT_INKS, TYPE_ROLES, type TypeRoleName } from "../type-roles";
import { DISPLAY, inkLine, notationProblem, TEXT, type MathStyle } from "./notation-marks";
import { readPdf, type PdfInk, type PdfPage } from "./pdf-file";
import { EPSILON, near } from "./rects";
import { INK_GREYS } from "../line-graph";
import type { PlacedTexts } from "./texts";

const FONTS: Readonly<Record<string, { family: string; weight: number }>> = FONT_FILES;
const BLACK = 0;
// External (Typst 0.15.1 PDF export): serializes PDF grey values as 9-digit floats, requiring 1e-6 tolerance.
const GREY_ROOM = 1e-6;
const PAPER_WHITE = 1;
// External (Typst 0.15.1 PDF export): writes glyph widths and text shifts as 32-bit floats, bounding width drift to 2 * 2^-14 / 1000 per glyph.
const WIDTH_ROOM = { perLetter: 2 * 2 ** -14 / 1000, fixed: 1e-6 };

const show = (n: number) => Math.round(n * 100) / 100;
const at = ({ x, y, w, h }: Rect) => `at (${show(x)}, ${show(y)}, ${show(w)} by ${show(h)})`;
const same = (a: Rect, b: Rect) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

type Wanted =
  | { kind: "fill"; rect: Rect; grey: number; radius: number }
  | { kind: "outline"; rect: Rect; grey: number; width: number; radius: number; dash: readonly number[] }
  | { kind: "text"; drawn: DrawnText; role: TypeRoleName }
  | { kind: "math"; drawn: DrawnText; notation: Notation; role: TypeRoleName; style: MathStyle };
type Shown = { kind: "fill"; rect: Rect; radius: number } | { kind: "outline"; rect: Rect; width: number; radius: number; dash: readonly number[] } | { kind: "text"; x: number; y: number; text: string; family: string; size: number; weight: number };

function shownText({ start, text }: DrawnText, role: TypeRoleName): Shown {
  const style = isTypeRole(role) ? { size: TYPE_ROLES[role].size, ...FONTS[TYPE_ROLES[role].font] } : { size: Number.NaN, family: role, weight: Number.NaN };
  return { kind: "text", x: start.x, y: start.y, text, ...style };
}
const shownWanted = (wanted: Exclude<Wanted, { kind: "math" }>): Shown => (wanted.kind === "text" ? shownText(wanted.drawn, wanted.role) : wanted.kind === "fill" ? { kind: "fill", rect: wanted.rect, radius: wanted.radius } : { kind: "outline", rect: wanted.rect, width: wanted.width, radius: wanted.radius, dash: wanted.dash });
const pdfGrey = (color: string) => (INK_GREYS[color] ?? Number.NaN) / 255;
const shownInk = (ink: Exclude<PdfInk, { kind: "line" }>): Shown => {
  if (ink.kind === "text") return { ...ink, ...(FONTS[ink.font.replace(/-Identity-H$/, "")] ?? { family: ink.font, weight: Number.NaN }) };
  return ink.kind === "outline" && ink.radius > 0 ? { ...ink, radius: ink.radius + ink.width / 2 } : ink;
};
const greyOf = (wanted: Wanted): number => {
  if (wanted.kind === "fill" || wanted.kind === "outline") return wanted.grey;
  return isTypeRole(wanted.role) ? TEXT_INKS[TYPE_ROLES[wanted.role].ink] / 255 : Number.NaN;
};

const MATH_FONT = "STIXTwoMath";

const mathBox = ({ start, natural: { w, above, below } }: DrawnText): Rect => ({ x: start.x, y: start.y - above, w, h: above + below });

type Point = { x: number; y: number };

function strokeCorners({ from, to, width }: Extract<PdfInk, { kind: "line" }>): Point[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length === 0) return [from];
  const side = { x: ((from.y - to.y) / length) * (width / 2), y: ((to.x - from.x) / length) * (width / 2) };
  return [from, to].flatMap((p) => [{ x: p.x + side.x, y: p.y + side.y }, { x: p.x - side.x, y: p.y - side.y }]);
}

function inMath(ink: PdfInk, box: Rect): boolean {
  const inside = ({ x, y }: Point) => x >= box.x - EPSILON && x <= box.x + box.w + EPSILON && y >= box.y - EPSILON && y <= box.y + box.h + EPSILON;
  if (ink.kind === "line") return strokeCorners(ink).every(inside);
  if (ink.kind !== "text" || !ink.font.startsWith(MATH_FONT)) return false;
  const y = inkLine(ink);
  return inside({ x: ink.x, y }) && inside({ x: ink.x + ink.w, y });
}

// External (Typst 0.15.1): measures glyph ink bounds in integer font units, up to 0.001 * size inside the true CFF outline.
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
  if (a.kind === "fill") return b.kind === "fill" && same(a.rect, b.rect) && near(a.radius, b.radius);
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
      const box = mathBox(model.drawn);
      const first = i;
      for (; i < inks.length && inMath(inks[i], box); i++) if (!(Math.abs(inks[i].grey - greyOf(model)) <= GREY_ROOM)) return `the PDF draws the notation "${model.drawn.text}" in the grey ${inks[i].grey}, and its role "${model.role}" has ${show(greyOf(model))}`;
      if (i === first) return `the PDF draws ${inkName(inks[i])} and the model has the notation "${model.drawn.text}" ${at(box)}`;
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

function wantedInk(pages: readonly PageModel[], { texts, flows, maths }: PlacedTexts): Wanted[][] {
  const included = new Set(pages);
  const reports = new Map<PageModel, Map<number, Map<Ink, Wanted[]>>>();
  const put = (page: PageModel, sheet: number, ink: Ink, wanted: Wanted[]) => {
    if (!included.has(page)) return;
    const sheets = reports.get(page) ?? new Map<number, Map<Ink, Wanted[]>>();
    const marks = sheets.get(sheet) ?? new Map<Ink, Wanted[]>();
    marks.set(ink, [...(marks.get(ink) ?? []), ...wanted]);
    sheets.set(sheet, marks);
    reports.set(page, sheets);
  };
  for (const { page, ink, drawn } of texts) {
    put(page, drawn.sheet, ink, [{ kind: "text", drawn, role: ink.displayRole ?? ink.role }]);
  }
  for (const { page, ink, pieces } of flows) {
    if (!pieces.length || !included.has(page)) continue;
    put(page, pieces[0].drawn.sheet, ink, pieces.map(({ token, drawn }): Wanted => {
      const notation = token.displayNotation ?? token.notation;
      return notation ? { kind: "math", drawn, notation, role: ink.role, style: TEXT } : { kind: "text", drawn, role: token.displayRole ?? token.role ?? ink.role };
    }));
  }
  for (const { page, ink, drawn, sourceInk } of maths) {
    put(page, drawn.sheet, sourceInk ?? ink, [{ kind: "math", drawn, notation: ink.notation, role: ink.role, style: DISPLAY }]);
  }
  const byPage = new Map([...reports].map(([page, sheets]) =>
    [page, [...sheets].sort(([a], [b]) => a - b).map(([, marks]) => marks)] as const));
  return pages.map(page => {
    const marks = byPage.get(page)?.shift();
    return page.regions.flatMap(r => r.ink).flatMap((ink): Wanted[] => {
      if (ink.kind === "fill") return [{ kind: "fill", rect: ink.rect, grey: pdfGrey(ink.color), radius: ink.radius ?? 0 }];
      if (ink.kind === "outline") return [{ kind: "outline", rect: ink.rect, grey: pdfGrey(ink.color), width: ink.width, radius: ink.radius ?? 0, dash: ink.dash ?? [] }];
      return marks?.get(ink) ?? [];
    });
  });
}

export function checkPdf(pages: readonly PageModel[], placed: PlacedTexts, pdf: Uint8Array): string[] {
  const read = readPdf(pdf);
  return typeof read === "string" ? [`The PDF ${read}.`] : checkPdfPages(pages, placed, read);
}

export function checkPdfPages(pages: readonly PageModel[], placed: PlacedTexts, read: readonly PdfPage[]): string[] {
  if (read.length !== pages.length) return [`The PDF has ${read.length} pages and the book has ${pages.length}.`];
  const wanted = wantedInk(pages, placed);
  return pages.flatMap((page, i) => {
    const problem = pageProblem(page, wanted[i], read[i]);
    return problem ? [`Page ${page.page}: ${problem}.`] : [];
  });
}
