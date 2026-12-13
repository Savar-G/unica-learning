import { describe, expect, it } from "vitest";
import { LEVEL_5_PAGE_LAYOUT } from "../build/book-input";
import { planBook } from "../build/build-book";
import { checkLayout } from "../checks/layout-check";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { fitDrawnWorkbookPages } from "./row-fit";
import { levelFivePageMeasurements } from "../checks/level-five-pages";

function continuation(template: string, shape: string, limits: unknown) {
  const side = (id: string) => ({
    template, instruction: "Calculate.", rowOrder: "authored",
    rows: [{ id, shape, limits, items: 8 }],
  });
  const snapshot = {
    id: "middle-of-topic", format: 1, level: { id: "five", name: "5" },
    topics: [{ id: "fractions", code: "5-1", title: "Fractions", sheets: ["practice"] }],
    sheets: [{ id: "practice", firstPage: 1, front: side("front"), back: side("back") }],
  };
  const book = {
    bookId: "test-layout", childId: "test-child", pageLayout: LEVEL_5_PAGE_LAYOUT,
    sheets: [{ sheetId: "practice", attempt: 1, qr: { front: "print-front", back: "print-back" } }],
  };
  return planBook({ snapshot, book });
}

describe("a continuation that opens the printed book", () => {
  it("adds the panel and balanced rows to an existing LCM worksheet", () => {
    const plan = continuation("book-lcm-1x8", "lcm.pair", { numbers: { min: 2, max: 12 }, form: "nested" });
    expect(plan.ok ? [] : plan.problems).toEqual([]);
    if (!plan.ok) return;
    expect(plan.pages.map(page => [page.template, page.rowFit])).toEqual([
      ["example-book-lcm-1x8", "balanced"], ["book-lcm-1x8", "balanced"],
    ]);
    expect(levelFivePageMeasurements(plan.pages[0]).solution).toBe(true);
  });

  it.skipIf(skipTypstTests())("fits eight guided rows under a compact Solution with a finished result", async () => {
    const plan = continuation("book-guided-fractions", "frac.add-guided", {
      bottom: { min: 2, max: 12 }, common: { min: 2, max: 24 }, relation: "double",
      regroup: "any", reduction: "any", pairs: "any", result: "any",
    });
    expect(plan.ok ? [] : plan.problems).toEqual([]);
    if (!plan.ok) return;
    const [page] = plan.pages;
    expect(page.regions.filter(region => region.role === "slot")).toHaveLength(8);
    expect(levelFivePageMeasurements(page).solution).toBe(true);
    const renderer = await openRenderer(testAssets());
    const pages = await fitDrawnWorkbookPages(renderer, [page]);
    const drawn = await renderer.render(pages);
    expect(checkLayout({ pages, items: plan.items, drawn, wholeBook: false })).toEqual([]);
  });
});
