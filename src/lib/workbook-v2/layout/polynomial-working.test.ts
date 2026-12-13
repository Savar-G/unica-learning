import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { PRINT_RULES, WORKED_POLYNOMIALS } from "../contract";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { WORKSHEET_EQUALS_RIGHT_BEARING } from "./worksheet-math-ink";

const side = (id: string, products: string[]) => ({
  template: WORKED_POLYNOMIALS,
  instruction: "Expand and collect like terms. Show your working.",
  rows: [{ id, shape: "poly.expand-product", items: products.length, limits: { products } }],
});
const snapshot = {
  format: 1, id: "product-practice", level: { id: "practice-level", name: "8" },
  topics: [{ id: "product-topic", code: "8-14", title: "Multiplication of Polynomials", sheets: ["product-sheet"] }],
  sheets: [{ id: "product-sheet", firstPage: 261,
    front: side("front-products", ["(9a+8b)(7c-6d)", "(4a-7b)(6c+5d)", "(3x+4)(5x-2)", "(2x^2+3x-4)(5x+6)"]),
    back: side("back-products", ["(7a+9b)(2c+8d)", "(5x^2+3x-4)(2x^2+7x+8)"]),
  }],
};
const plan = () => planBook({ snapshot, book: { bookId: "polynomial-book", childId: "test-child",
  sheets: [{ sheetId: "product-sheet", attempt: 1, qr: { front: "front", back: "back" } }],
} });

describe("long worked polynomial rows", () => {
  it("admits longer keys with four full-width rows and separate working", () => {
    const result = plan();
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.items.some(item => item.answer.parts[0].value.length > 16)).toBe(true);
    for (const page of result.pages) {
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

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("draws superscripts, keeps the visible gap and checks complete keys", async () => {
    const renderer = await openRenderer(testAssets());
    const result = plan();
    if (!result.ok) throw new Error(result.problems.join("\n"));
    for (const page of result.pages) {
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
