import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { FACTORING_GUIDE_EXAMPLE, FACTORING_GUIDE_TEMPLATE, POLYNOMIAL_EXAMPLE, PRINT_RULES, WORKED_POLYNOMIALS } from "../contract";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { storyPairTemplate } from "./story-pair-working";
import { WORKSHEET_EQUALS_RIGHT_BEARING } from "./worksheet-math-ink";

const products = (id: string, list: string[]) => ({ id, shape: "poly.expand-product", items: list.length, limits: { products: list } });
type Row = { id: string; shape: string; items: number; limits: Record<string, string[]> };
const sideOn = (template: string, ...rows: Row[]) => ({
  template,
  instruction: "Simplify each expression. Show your working.",
  rowOrder: "authored",
  rows,
});
const side = (...rows: Row[]) => sideOn(WORKED_POLYNOMIALS, ...rows);
// Rules for every workbook, every level (2026-12-13): each form is worked where it first appears. This sheet introduces
// both forms on the approved example sheet, so the long rows below keep the full page.
const introduction = { id: "introduction", firstPage: 259,
  front: sideOn(POLYNOMIAL_EXAMPLE, { ...products("first-products", ["(x+2)(3x+5)", "(x+3)(5x+2)", "(x+4)(2x+3)"]), items: 1 }),
  back: sideOn(POLYNOMIAL_EXAMPLE, { id: "first-quotients", shape: "poly.divide-monomial", items: 1,
    limits: { quotients: ["(6x^3+4x^2)/(2x)", "(8x^3+12x^2)/(4x)"] } }),
};
const snapshot = {
  format: 1, id: "product-practice", level: { id: "practice-level", name: "8", contentRules: "source-content-v1" },
  topics: [{ id: "product-topic", code: "8-14", title: "Multiplication of Polynomials", sheets: ["introduction", "product-sheet"] }],
  sheets: [introduction, { id: "product-sheet", firstPage: 261,
    front: side(
      products("front-products", ["(9a+8b)(7c-6d)", "(4a-7b)(6c+5d)", "(2x^2+3x-4)(5x+6)"]),
      { id: "front-quotient", shape: "poly.divide-monomial", items: 1, limits: { quotients: ["(20x^4-15x^3+10x^2)/(5x^2)"] } },
    ),
    back: side(products("back-products", ["(7a+9b)(2c+8d)", "(5x^2+3x-4)(2x^2+7x+8)"])),
  }],
};
const plan = () => planBook({ snapshot, book: { bookId: "polynomial-book", childId: "test-child",
  sheets: [{ sheetId: "introduction", attempt: 1, qr: { front: "intro-front", back: "intro-back" } },
    { sheetId: "product-sheet", attempt: 1, qr: { front: "front", back: "back" } }],
} });

const practice = <P extends { sheetId: string }>(pages: readonly P[]) => pages.filter(page => page.sheetId === "product-sheet");

describe("long worked polynomial rows", () => {
  it("works each polynomial form where it first appears, with its method and an intermediate step", () => {
    const result = plan();
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const panels = result.pages.map(page => page.regions.find(region => region.role === "example")?.ink
      .flatMap(mark => mark.kind === "text" ? [mark.text] : []).join(" ") ?? "");
    expect(panels[0]).toMatch(/Multiply every term in one bracket.* = .*x\^2\+\d+x\+\d+x\+/);
    expect(panels[1]).toMatch(/Divide each term on the top by the bottom.* ÷ \(\dx\) = /);
    expect(panels.slice(2)).toEqual(["", ""]);
  });

  it.each([FACTORING_GUIDE_TEMPLATE, FACTORING_GUIDE_EXAMPLE])("leaves a full writing line on both sides of %s", (template) => {
    const { sides } = storyPairTemplate(template);
    for (const { places } of Object.values(sides)) {
      for (const place of places) {
        const work = place.storyPair!.work;
        expect(work.h).toBeGreaterThanOrEqual(PRINT_RULES.workLine);
        expect(work.y).toBeGreaterThan(place.prompt.y + place.prompt.h);
        expect(work.y + work.h).toBeLessThan(place.fields[0].area.reach.y);
      }
    }
  });

  it("admits longer keys with four full-width rows and separate working", () => {
    const result = plan();
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(practice(result.pages)).toHaveLength(2);
    expect(result.items.some(item => item.answer.parts[0].value.length > 16)).toBe(true);
    for (const page of practice(result.pages)) {
      const works = page.regions.filter(region => region.role === "work");
      const reaches = page.regions.filter(region => region.role === "reach");
      expect(works).toHaveLength(page.side === "front" ? 4 : 2);
      for (const [i, work] of works.entries()) {
        expect(work.rect.y).toBeGreaterThanOrEqual(reaches[i].rect.y + reaches[i].rect.h);
        expect(work.rect.h).toBeGreaterThanOrEqual(3 * PRINT_RULES.workLine);
      }
      expect(works.at(-1)!.rect.y + works.at(-1)!.rect.h).toBeCloseTo(700);
    }
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("draws superscripts and stacked division with the visible gap and correct keys", async () => {
    const renderer = await openRenderer(testAssets());
    const result = plan();
    if (!result.ok) throw new Error(result.problems.join("\n"));
    for (const page of practice(result.pages)) {
      const { texts } = await renderer.report([page]);
      const equals = texts.filter(mark => mark.text === "=").sort((a, b) => a.start.y - b.start.y);
      const answers = page.regions.filter(region => region.role === "answer");
      expect(equals).toHaveLength(answers.length);
      for (const [i, answer] of answers.entries()) {
        expect(answer.rect.x - PRINT_RULES.answer.outline / 2 - (equals[i].end.x - WORKSHEET_EQUALS_RIGHT_BEARING)).toBeCloseTo(4, 2);
      }
    }
    const report = await checkBank(snapshot, renderer, { seeds: 2, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
  });
});
