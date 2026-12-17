// Writes the PDF that a typesetter makes when it draws exactly the model, for tests that need no Typst. It has the form of
// the files of the pinned Typst: one white page area, then the inks of the page in order.
import { deflateSync } from "node:zlib";
import type { Ink, PageModel, Rect } from "../contract";
import { INK_GREYS } from "../line-graph";
import { FONT_FILES, TEXT_INKS, TYPE_ROLES, type FontFile } from "../type-roles";
import type { Segment } from "../checks/cff";
import { BLOCK, cidFontProgram } from "./fake-cff";
import { BAR, fractionDrawing, linesOf } from "./fake-typesetter";

/** The math font, which draws notation and no text of the model. */
const MATH_FONT = "STIXTwoMath-Regular";
/** The font files of the type table, after them one that is not in it, for the tests that must find it, and the math font. */
const FONTS: readonly string[] = [...(Object.keys(FONT_FILES) as FontFile[]), "GeistMono-Medium", MATH_FONT];
/** A font for the texts of one length and size, whose letters are so wide that each text is as wide as its bar. */
const fontName = (font: FontFile, length: number, size: number): string => `f${FONTS.indexOf(font)}x${length}x${size}`;
const FONT_NAME = /\/(f(\d)x(\d+)x([\d.]+)) /g;

const hex = (code: number) => code.toString(16).padStart(4, "0");
const box = ({ w, h }: Rect) => `0 0 m ${w} 0 l ${w} ${h} l 0 ${h} l\nh`;
/**
 * A rectangle with round corners as the pinned Typst writes it: four lines and four quarter curves. A filled one closes; an
 * outline ends where it starts, and its line stands in the middle of the stroke, so its curves are half a stroke smaller.
 */
const roundBox = ({ w, h }: Rect, r: number, closed: boolean) => {
  const k = 0.5522847498 * r;
  return [
    `${r} 0 m ${w - r} 0 l ${w - r + k} 0 ${w} ${r - k} ${w} ${r} c`,
    `${w} ${h - r} l ${w} ${h - r + k} ${w - r + k} ${h} ${w - r} ${h} c`,
    `${r} ${h} l ${r - k} ${h} 0 ${h - r + k} 0 ${h - r} c`,
    `0 ${r} l 0 ${r - k} ${r - k} 0 ${r} 0 c`,
  ].join(" ") + (closed ? "\nh" : "");
};
const at = (x: number, y: number) => `q 1 0 0 -1 ${x} ${y} cm`;

/** One character of notation in the math font, starting at (x, y) on its line, as wide as a bar, in a grey from 0 to 1. */
export const mathGlyphOf = (character: string, x: number, y: number, size: number, height: number, grey = 0): string =>
  `${at(x, height - y)}/c0 cs ${grey} scn\nBT 0 Tr/f${FONTS.indexOf(MATH_FONT)}x1x${size} ${size} Tf 1 0 0 -1 0 0 Tm[<${hex(character.charCodeAt(0))}>]TJ\nET\nQ`;

export const fillOf = (rect: Rect, height: number, grey = 0, radius = 0): string => `/Artifact<</Type/Layout>>BDC\n${at(rect.x, height - rect.y)}/c0 cs ${grey} scn ${radius > 0 ? roundBox(rect, radius, true) : box(rect)}\nf\nQ\nEMC`;

/** The drawing commands of one ink. */
export function commandsOf(ink: Ink, height: number): string[] {
  if (ink.kind === "fill") return [fillOf(ink.rect, height, (INK_GREYS[ink.color] ?? 0) / 255, ink.radius ?? 0)];
  if (ink.kind === "outline") {
    const radius = ink.radius ?? 0;
    return [`${at(ink.rect.x, height - ink.rect.y)}/c0 CS ${(INK_GREYS[ink.color] ?? 0) / 255} SCN ${ink.width} w 4 M${ink.dash ? `[${ink.dash.join(" ")}]0 d` : ""} ${radius > 0 ? roundBox(ink.rect, radius - ink.width / 2, false) : box(ink.rect)}\nS\nQ`];
  }
  if (ink.kind !== "text" && ink.kind !== "flow" && ink.kind !== "math") return [];
  const { ink: colour, size: roleSize } = TYPE_ROLES[ink.role];
  const grey = TEXT_INKS[colour] / 255;
  const fraction = ink.kind === "math" && fractionDrawing(ink);
  if (fraction) {
    const { glyphs, bar } = fraction;
    // Notation alone on its line is in display, so the digits of a stacked fraction are in the size of its role.
    return [
      ...glyphs.map(({ character, x, y }) => mathGlyphOf(character, x, y, roleSize, height, grey)),
      `${at(bar.x, height - bar.y)}/c0 CS ${grey} SCN ${bar.stroke} w 0 0 m ${bar.w} 0 l\nS\nQ`,
    ];
  }
  // The role of each line: a token with a role of its own prints in it (the bold "Note:").
  const roles = ink.kind === "flow" ? ink.tokens.flatMap((t) => t.pieces.map(() => t.role ?? ink.role)) : [ink.role];
  // A minus sign in a flow is notation, so Typst draws it in the math font.
  const signs = ink.kind === "flow" ? ink.tokens.flatMap((t) => t.pieces.map(() => t.notation?.kind === "sign")) : [];
  return linesOf(ink).map(({ text, start, size }, i) => {
    if (signs[i]) return mathGlyphOf(text, start.x, start.y, size, height, grey);
    const codes = [...text].map((c) => hex(c.charCodeAt(0))).join("");
    const role = TYPE_ROLES[roles[i] ?? ink.role];
    return `/Span<</MCID 0>>BDC\n${at(start.x, height - start.y)}/c0 cs ${TEXT_INKS[role.ink] / 255} scn\nBT 0 Tr/${fontName(role.font, text.length, size)} ${size} Tf 1 0 0 -1 0 0 Tm[<${codes}>]TJ\nET\nQ\nEMC`;
  });
}

export interface FakePage { w: number; h: number; commands: string[]; more?: string }

export const pdfPageOf = (page: PageModel): FakePage =>
  ({ ...page.size, commands: [`/Artifact BMC\nq 1 0 0 -1 0 ${page.size.h} cm/c0 cs 1 scn ${box({ x: 0, y: 0, ...page.size })}\nf\nQ\nEMC`, ...page.regions.flatMap((r) => r.ink.flatMap((ink) => commandsOf(ink, page.size.h)))] });

const CMAP = `1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${Array.from({ length: 4 }, (_, part) => `${64} beginbfchar\n${Array.from({ length: 64 }, (_v, i) => `<${hex(part * 64 + i)}> <${hex(part * 64 + i)}>`).join("\n")}\nendbfchar`).join("\n")}\n9 beginbfchar\n${["2013", "2018", "2019", "201c", "201d", "2190", "2192", "2460", "2461"].map((c) => `<${c}> <${c}>`).join("\n")}\nendbfchar`;
/**
 * The math font also names the root sign, the minus sign, and a small digit 2 below the line and a wide one, which are not
 * the digit 2.
 */
const MATH_CMAP = `${CMAP}\n4 beginbfchar\n<221a> <221a>\n<2212> <2212>\n<2082> <2082>\n<ff12> <ff12>\nendbfchar`;
/** A text font names the minus sign only when a page prints one in it, as the Solution panel does. */
const MINUS = 0x2212;
const MINUS_CMAP = `${CMAP}\n1 beginbfchar\n<2212> <2212>\nendbfchar`;

/** The codes that each font of the pages shows, by the name of the font. */
const SHOWN = /\/(f\d+x\d+x[\d.]+) [\d.]+ Tf[^[]*\[<([0-9a-f]+)>\]TJ/g;
function codesOf(pages: readonly FakePage[]): Map<string, Set<number>> {
  const codes = new Map<string, Set<number>>();
  for (const [, name, hexes] of pages.flatMap(({ commands }) => [...commands.join("\n").matchAll(SHOWN)])) {
    const own = codes.get(name) ?? new Set<number>();
    for (const code of hexes.match(/.{4}/g) ?? []) own.add(parseInt(code, 16));
    codes.set(name, own);
  }
  return codes;
}

/**
 * The PDF of the pages. The math font embeds its outlines as Typst does (a CID-keyed CFF, FontFile3): a synthetic block for
 * each code that it shows (`BLOCK`), or the outline that `mathOutlines` gives for that code.
 */
export function pdfFile(pages: readonly FakePage[], { colours = 1, catalog = "", packed = false, widthError = 0, mathOutlines = new Map() as ReadonlyMap<number, readonly Segment[]> } = {}): Uint8Array {
  const stream = (body: string, filter = "") => `<</Length ${body.length}${filter}>>\nstream\n${body}\nendstream`;
  const drawing = (body: string) => (packed ? stream(deflateSync(body).toString("latin1"), "/Filter/FlateDecode") : stream(body));
  const fonts = new Map(pages.flatMap(({ commands }) => [...commands.join("\n").matchAll(FONT_NAME)]).map(([, name, font, length, size]) => [name, { base: FONTS[Number(font)], width: (1000 * BAR) / (Number(length) * Number(size)) }]));
  const first = 6 + fonts.size * 2;
  const codes = codesOf(pages);
  // The font programs of the math font come after the pages, one for each name of the font.
  const programs = [...fonts].filter(([, { base }]) => base === MATH_FONT).map(([name]) => name);
  const programRef = (name: string) => `${first + 2 * pages.length + programs.indexOf(name)} 0 R`;
  const descriptor = (name: string, base: string) => (base === MATH_FONT ? `/FontDescriptor<</Type/FontDescriptor/FontName/ABCDEF+${base}/FontFile3 ${programRef(name)}>>` : "");
  const objects = [
    `<</Type/Catalog/Pages 2 0 R${catalog}>>`,
    `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${first + 2 * i} 0 R`).join(" ")}]>>`,
    `<</ProcSet[/PDF/Text]/ColorSpace<</c0 4 0 R>>/Font<<${[...fonts.keys()].map((name, i) => `/${name} ${6 + 2 * i} 0 R`).join("")}>>>>`,
    "[/ICCBased 5 0 R]",
    stream("").replace("<<", `<</N ${colours}`),
    ...[...fonts].flatMap(([name, { base, width }], i) => [
      `<</Type/Font/Subtype/Type0/BaseFont/ABCDEF+${base}/Encoding/Identity-H/DescendantFonts[<</Type/Font/DW 0/W[0 65535 ${width + widthError}]${descriptor(name, base)}>>]/ToUnicode ${7 + 2 * i} 0 R>>`,
      stream(base === MATH_FONT ? MATH_CMAP : codes.get(name)?.has(MINUS) ? MINUS_CMAP : CMAP),
    ]),
    ...pages.flatMap(({ w, h, commands, more = "" }, i) => [`<</Type/Page/Resources 3 0 R/MediaBox[0 0 ${w} ${h}]/Parent 2 0 R/Contents ${first + 2 * i + 1} 0 R${more}>>`, drawing(commands.join("\n"))]),
    ...programs.map((name) => {
      const program = cidFontProgram(new Map([...(codes.get(name) ?? [])].map((code) => [code, mathOutlines.get(code) ?? BLOCK])));
      return stream(Buffer.from(program).toString("latin1"), "/Subtype/CIDFontType0C");
    }),
  ];
  let file = "%PDF-1.7\n";
  const offsets = objects.map((body, i) => {
    const offset = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f\r\n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n\r\n`).join("")}`;
  return Buffer.from(`${file}${table}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${file.length}\n%%EOF`, "latin1");
}

export const pagesPdf = (pages: readonly PageModel[]): Uint8Array => pdfFile(pages.map(pdfPageOf));
