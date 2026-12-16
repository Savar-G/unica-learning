import { describe, expect, it } from "vitest";
import { LEVEL_5_PAGE_LAYOUT } from "../build/book-input";
import { planBook } from "../build/build-book";
import { checkLayout } from "../checks/layout-check";
import { levelFivePageMeasurements } from "../checks/level-five-pages";
import { openRenderer } from "../render/typst";
import { levelFiveRepeatsSnapshot, REPEATED_OPENERS } from "../testing/level-five-repeats";
import { skipTypstTests, testAssets } from "../testing/typst";
import { fitDrawnWorkbookPages } from "./row-fit";

const snapshot = levelFiveRepeatsSnapshot();

/** The sheets in this order, as a repeat of an earlier book. */
function plan(sheetIds: readonly string[], childId = "made-up-child") {
  const result = planBook({ snapshot, book: {
    bookId: "repeated-openers", childId, region: "CA", pageLayout: LEVEL_5_PAGE_LAYOUT,
    sheets: sheetIds.map((sheetId, i) => ({ sheetId, attempt: 2, startsDay: i === 0, qr: { front: `front-${i}`, back: `back-${i}` } })),
  } });
  if (!result.ok) throw new Error(result.problems.join("\n"));
  return result;
}

describe("a repeated Level 5 sheet that opens its topic", () => {
  it.each(REPEATED_OPENERS)("prints %s under a worked Solution", (sheetId) => {
    const [front, back] = plan([sheetId]).pages;
    expect(levelFivePageMeasurements(front).solution).toBe(true);
    expect(levelFivePageMeasurements(back).solution).toBe(false);
  });

  it.skipIf(skipTypstTests()).each(REPEATED_OPENERS)("fits %s on the printed page", async (sheetId) => {
    const first = plan([sheetId]);
    const renderer = await openRenderer(testAssets());
    const pages = await fitDrawnWorkbookPages(renderer, first.pages);
    const drawn = await renderer.render(pages);
    expect(checkLayout({ pages, items: first.items, drawn, wholeBook: false })).toEqual([]);
  });
});
