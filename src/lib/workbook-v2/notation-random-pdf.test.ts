import fc from "fast-check";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkFit } from "./checks/fit";
import { checkImages } from "./checks/images";
import { checkPdfPages } from "./checks/pdf";
import { readPdf } from "./checks/pdf-file";
import { placeTexts } from "./checks/texts";
import { notationText, readNotation } from "./notation";
import type { Renderer } from "./renderer";
import { nested } from "./testing/notation-arbitraries";
import { quickRenderer, skipTypstTests } from "./testing/typst";
import type { TypeRoleName } from "./type-roles";
import { notationPages as pagesOf } from "./testing/notation-sheet";

const SMALL_TO_LARGE: readonly TypeRoleName[] = ["time-log", "instruction", "example-maths"];
const read = (raw: unknown) => readNotation(JSON.parse(JSON.stringify(raw)));

describe.skipIf(skipTypstTests())("seeded notation in printed slots", () => {
  let folder = "";
  let renderer: Renderer;
  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "workbook-v2-notation-"));
    renderer = await quickRenderer(folder);
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  // UNI-356: the reader reads where each glyph of the math font paints from the outline in the embedded STIX Two Math
  // subset, so the check sees ink that leaves the box of its notation, a tall sign that lost a piece, and an exponent that
  // dropped down a tall base. Each test changes one thing of a real PDF of the pinned Typst.
  type TextInk = Extract<PdfInk, { kind: "text" }>;
  /** An ink moved down by `dy` points, with the paint of its glyphs. */
  const moved = (ink: TextInk, dy: number): TextInk => ({ ...ink, y: ink.y + dy, paint: ink.paint?.map((p) => p && { ...p, top: p.top + dy, bottom: p.bottom + dy }) });
  const mathTexts = (page: PdfPage) => page.ink.filter((ink): ink is TextInk => ink.kind === "text" && ink.font.startsWith("STIXTwoMath"));
  /** The top and the bottom of the box that Typst reports for the notation of a page. */
  const boxOf = (placed: PlacedTexts, page: PageModel) => {
    const found = placed.maths.find((m) => m.page === page);
    if (!found) throw new Error("The page has no notation.");
    return { top: found.drawn.start.y - found.drawn.natural.above, bottom: found.drawn.start.y + found.drawn.natural.below };
  };
  /** The pieces of the tall sign whose first piece is the first text `sign` of a page, from the bottom up. */
  const piecesOf = (page: PdfPage, sign: string, nth = 0) => {
    const texts = mathTexts(page);
    const first = texts.filter((t) => t.text === sign)[nth];
    return texts.filter((t) => Math.abs(t.x - first.x) < 0.001 && t.glyphs === 1 && (t.text === sign || t.text === UNNAMED) && t.size === first.size && t.y <= first.y && first.y - t.y < 10 * t.size);
  };
  /** A tall tower of stacked fractions: Typst draws the brackets round it from pieces. */
  const tower = (k: number): Notation => (k === 0 ? num("1") : stacked(tower(k - 1), num(String(k))));
  const tall = (k: number): Notation => stacked(tower(k), tower(k));

  it("refuses a glyph whose ink leaves the box of its notation though its baseline stays inside", async () => {
    const pages = pagesOf([{ kind: "var", name: "y" }]);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    expect(checkPdfPages(pages, placed, read)).toEqual([]);
    const [letter] = mathTexts(read[0]);
    const box = boxOf(placed, pages[0]);
    const paint = letter.paint?.[0];
    if (!paint) throw new Error("The y paints nothing.");
    // The box is round the ink of the y, to within one unit of the font.
    expect(Math.abs(paint.top - box.top)).toBeLessThan(0.02 + letter.size / 1000);
    expect(Math.abs(paint.bottom - box.bottom)).toBeLessThan(0.02 + letter.size / 1000);
    const shifted = (dy: number) => {
      expect(letter.y + dy).toBeGreaterThan(box.top);
      expect(letter.y + dy).toBeLessThan(box.bottom);
      return checkPdfPages(pages, placed, [{ ...read[0], ink: read[0].ink.map((ink) => (ink === letter ? moved(letter, dy) : ink)) }]);
    };
    expect(shifted(box.bottom - paint.bottom + 0.5)).toEqual([expect.stringMatching(/^Page 381: the PDF draws the notation "y" with ".+" painted 0\.5 points below its box at /)]);
    expect(shifted(box.top - paint.top - 0.5)).toEqual([expect.stringMatching(/^Page 381: the PDF draws the notation "y" with ".+" painted 0\.5 points above its box at /)]);
  });

  it("refuses a tall bar or bracket with a piece missing or a piece of another sign, and an exponent dropped part of the way down a tall base", async () => {
    // Towers of 3 fractions and more, as deep as the reader takes them (NOTATION_LIMITS): the first where the bar has 4
    // pieces or more and the bracket 3 or more.
    const threes = (k: number): Notation[] => [{ kind: "abs", body: tall(k) }, { kind: "group", body: tall(k) }, { kind: "power", base: { kind: "group", body: tall(k) }, exponent: num("2") }];
    const depths = [3, 4, 5, 6, 7, 8].filter((k) => threes(k).every((n) => readNotation(n).ok));
    expect(depths.length).toBeGreaterThan(1);
    const notations = depths.flatMap(threes);
    const pages = pagesOf(notations);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    const at = depths.findIndex((_, d) => piecesOf(read[3 * d], "|").length >= 4 && piecesOf(read[3 * d + 1], "(").length >= 3);
    expect(at).toBeGreaterThanOrEqual(0);
    const [bar, bracket, power] = [3 * at, 3 * at + 1, 3 * at + 2];
    expect(checkPdfPages([pages[bar], pages[bracket], pages[power]], placed, [read[bar], read[bracket], read[power]])).toEqual([]);
    const changed = (page: number, change: (ink: PdfInk) => PdfInk | null) => checkPdfPages([pages[page]], placed, [{ ...read[page], ink: read[page].ink.flatMap((ink) => change(ink) ?? []) }]);
    const problem = (page: number, text: string) => [`Page 381: the PDF draws the notation "${notationText(notations[page])}" ${text}.`];

    // The bar: its second piece left out leaves a gap, as Typst overlaps the pieces of a bar of 4 or more by less than
    // half; its top piece left out leaves it shorter than the bar on the other side.
    const left = piecesOf(read[bar], "|");
    expect(changed(bar, (ink) => (ink === left[1] ? null : ink))).toEqual(problem(bar, 'with a gap between pieces 1 and 2 of "|"'));
    expect(changed(bar, (ink) => (ink === left[left.length - 1] ? null : ink))).toEqual(problem(bar, 'with "|" and "|" not of one height'));

    // The bracket: its top part left out, or each top part in the place of the other (the PDF then shows the glyph of the
    // other bracket at the same place). A renumbered subset hides which glyph of the font each piece is; the print of its
    // outline does not.
    const [open, close] = [piecesOf(read[bracket], "("), piecesOf(read[bracket], ")")];
    const [openTop, closeTop] = [open[open.length - 1], close[close.length - 1]];
    expect(changed(bracket, (ink) => (ink === openTop ? null : ink))).toEqual(problem(bracket, 'with the pieces of "(" not the parts of that sign'));
    expect(changed(bracket, (ink) => (ink === openTop ? { ...openTop, prints: closeTop.prints } : ink === closeTop ? { ...closeTop, prints: openTop.prints } : ink))).toEqual(problem(bracket, 'with the pieces of "(" not the parts of that sign'));

    // The exponent 2 of the tall group, moved down to 1.5 points under the lowest place that Typst can give its baseline
    // (0.23 of the size of the base below the top of the base's ink), still far above the line of the base.
    const marks = mathTexts(read[power]);
    const two = marks[marks.length - 1];
    const base = marks.slice(0, -1);
    const size = Math.max(...base.map((m) => m.size));
    const target = Math.min(...base.flatMap((m) => (m.paint ?? []).flatMap((p) => (p ? [p.top] : [])))) + 0.23 * size + 1.5;
    expect(two.text).toBe("2");
    expect(target).toBeGreaterThan(two.y);
    expect(target).toBeLessThan(Math.max(...base.map((m) => m.y)) - 0.03 * size - 1);
    expect(changed(power, (ink) => (ink === two ? moved(two, target - two.y) : ink))).toEqual(problem(power, `with the exponent of the power "${notationText(notations[power])}" dropped below the top of its base`));
  });

  it("takes an exponent that Typst raises by its shift only, over a text-like base whose top is higher than the drop of a tall base", async () => {
    // A digit, and a bracket of a script (another glyph of the font, which is text-like), with Typst's own exponents.
    const group = { kind: "power", base: { kind: "group", body: num("45.3") }, exponent: { kind: "sign", sign: "≥" } } as const;
    const notations: Notation[] = [{ kind: "row", items: [{ kind: "power", base: x, exponent: num("2") }, { kind: "sign", sign: "+" }, { kind: "power", base: num("3"), exponent: { kind: "row", items: [{ kind: "var", name: "n" }, { kind: "sign", sign: "+" }, num("1")] } }] }, { kind: "root", index: group, radicand: num("8") }];
    const pages = pagesOf(notations, "time-log");
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    expect(checkPdfPages(pages, placed, read)).toEqual([]);
    /** How far the baseline of the exponent is below the top of the ink of its base, as a part of the size of the base. */
    const drop = (base: TextInk[], exponent: TextInk) => (exponent.y - Math.min(...base.flatMap((m) => (m.paint ?? []).flatMap((p) => (p ? [p.top] : []))))) / base[0].size;
    const [, , , three, n] = mathTexts(read[0]);
    expect([three.text, drop([three], n)]).toEqual(["3", expect.closeTo(0.284, 2)]);
    // In the index the bracket of a script is not one of the sizes of the bracket, and the exponent drops 0.585 of its size.
    const index = mathTexts(read[1]).filter((t) => t.size < 6);
    const open = index.find((t) => t.text === "(");
    expect(open?.prints?.length).toBe(1);
    expect(TALL_SIGNS["("].variants).not.toContain(open?.prints?.[0]);
    expect(drop(index.slice(0, -1), index[index.length - 1])).toBeCloseTo(0.585, 2);
  });

  it("refuses a part of a stacked fraction whose ink reaches over the bar though its baseline stays above it", async () => {
    const fraction = stacked({ kind: "var", name: "y" }, num("2"));
    const pages = pagesOf([fraction]);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    expect(checkPdfPages(pages, placed, read)).toEqual([]);
    const [letter] = mathTexts(read[0]);
    const line = read[0].ink.find((ink): ink is Extract<PdfInk, { kind: "line" }> => ink.kind === "line");
    const paint = letter.paint?.[0];
    if (!line || !paint) throw new Error("The fraction has no bar or its y paints nothing.");
    const barTop = Math.min(line.from.y, line.to.y) - line.width / 2;
    const dy = barTop - paint.bottom + 0.3;
    expect(letter.y + dy).toBeLessThan(barTop - 1);
    expect(checkPdfPages(pages, placed, [{ ...read[0], ink: read[0].ink.map((ink) => (ink === letter ? moved(letter, dy) : ink)) }])).toEqual([`Page 381: the PDF draws the notation "${notationText(fraction)}" with "y" of the fraction "${notationText(fraction)}" painted over its bar.`]);
  });

  // UNI-356: no check of a painted extent, a tall sign or an exponent may refuse what the pinned Typst draws. At least
  // 1,000 random notations of every kind (seed 356), each alone in its slot in the three roles, pass where they fit.
  it("passes the PDF check for 1,000 random notations of every kind that fit their slot, with seed 356", async () => {
    const notations = fc.sample(nested(3), { numRuns: 3000, seed: 356 }).filter((n) => read(n).ok);
    const refused: string[] = [];
    let checked = 0;
    for (let start = 0, round = 0; start < notations.length && checked < 1000; start += 150, round++) {
      const batch = notations.slice(start, start + 150);
      const pages = pagesOf(batch, SMALL_TO_LARGE[round % SMALL_TO_LARGE.length]);
      const { pdf, texts, images } = await renderer.render(pages);
      const placed = placeTexts(pages, texts);
      const drawn = readPdf(pdf);
      if (typeof drawn === "string") throw new Error(drawn);
      pages.forEach((page, i) => {
        const own = { texts: [], flows: [], maths: placed.maths.filter((m) => m.page === page), problems: [] };
        if (checkFit(own).length > 0 || checkImages([page], [images[i]]).length > 0) return;
        checked++;
        refused.push(...checkPdfPages([page], placed, [drawn[i]]).map((problem) => `${notationText(batch[i])}: ${problem}`));
      });
    }
    expect(refused).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(1000);
  }, 900_000);
});
