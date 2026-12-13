import { describe, expect, it } from "vitest";
import { LEVEL_5_PAGE_LAYOUT } from "../build/book-input";
import { planBook } from "../build/build-book";
import { checkLayout } from "../checks/layout-check";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { fitDrawnWorkbookPages } from "./row-fit";
import { levelFivePageMeasurements } from "../checks/level-five-pages";
import inventedRequest from "../fixtures/book-invented-topic.json";
import { COMPACT_STORY_FLOW, COMPACT_STORY_WORK, FRACTION_STORY_TEMPLATE } from "./story-place";
import { inventedSnapshotFile } from "../testing/sample";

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

  it("prints the denominator after the filled numerator in a rewrite Solution", () => {
    const plan = continuation("book-guided-fractions", "frac.rewrite", {
      bottom: { min: 2, max: 9 }, target: { min: 8, max: 30 }, mode: "one",
    });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const example = plan.pages[0].regions.find(region => region.role === "example");
    expect(example?.ink.filter(mark => mark.kind === "fill" && mark.color === "black")).toHaveLength(2);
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

it.skipIf(skipTypstTests())("fits a long Level 5 story without reducing work space or moving the bottom line", async () => {
  const snapshot = inventedSnapshotFile();
  snapshot.level = { id: "level-5", name: "5" };
  snapshot.topics[0].code = "5-1";
  const opener = snapshot.sheets[0].front;
  opener.template = "example-columns-2x3";
  for (const row of opener.rows) row.items = 3;
  snapshot.sheets.at(-1)!.back.template = FRACTION_STORY_TEMPLATE;
  const context = "During the afternoon, the group worked together to tidy the room, clear all the tables and set out the supplies for the next activity.";
  for (const question of snapshot.questions) {
    for (const phrasing of question.phrasings) {
      phrasing.tokens.unshift(...context.split(" ").map(word => ({ word })));
    }
  }
  const book = { ...inventedRequest, pageLayout: LEVEL_5_PAGE_LAYOUT };
  const plan = planBook({ snapshot, book });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  const renderer = await openRenderer(testAssets());
  const pages = await fitDrawnWorkbookPages(renderer, plan.pages.slice(-2));
  const drawn = await renderer.render(pages);
  for (const page of pages) {
    const flows = page.regions.flatMap(region => region.ink.filter(mark => mark.kind === "flow"));
    expect(Math.max(...flows.map(mark => mark.rect.h))).toBeGreaterThan(COMPACT_STORY_FLOW);
    expect(page.regions.filter(region => region.role === "work").map(region => region.rect.h)).toEqual(Array(3).fill(COMPACT_STORY_WORK));
    expect(levelFivePageMeasurements(page).lastBoxBottom).toBeCloseTo(699.14);
  }
  expect(checkLayout({ pages, items: plan.items, drawn, wholeBook: false })).toEqual([]);
});
