import { expect, it } from "vitest";
import { LEVEL_7_PAGE_LAYOUT } from "../build/book-input";
import { planBook } from "../build/build-book";
import { checkLayout, wrappedUnits } from "../checks/layout-check";
import { bottom } from "../checks/rects";
import { placeTexts } from "../checks/texts";
import { mathToken, wordToken, type PageModel } from "../contract";
import inventedRequest from "../fixtures/book-invented-topic.json";
import { openRenderer } from "../render/typst";
import { inventedSnapshotFile } from "../testing/sample";
import { skipTypstTests, testAssets } from "../testing/typst";
import { EXAMPLE_RATIONAL_STORY, RATIONAL_STORY_SEVEN_TEMPLATE } from "./rational-story-place";
import { fitDrawnWorkbookPages } from "./row-fit";
import { COMPACT_STORY_FLOW, COMPACT_STORY_WORK } from "./story-place";

function storyPlan() {
  const snapshot = inventedSnapshotFile();
  snapshot.level = { id: "level-7", name: "7" };
  snapshot.topics[0].code = "7-1";
  const sheet = snapshot.sheets.at(-1)!;
  Object.assign(sheet.front, {
    template: EXAMPLE_RATIONAL_STORY,
    rowFit: "balanced",
    authoredExample: {
      story: "Three friends share 12 apples equally. How many apples does each friend get?",
      equation: "12 ÷ 3 = 4",
      explanation: "Divide the number of apples by the number of friends.",
    },
  });
  Object.assign(sheet.back, { template: RATIONAL_STORY_SEVEN_TEMPLATE, rowFit: "balanced" });
  const context = "Before the fair opened, volunteers checked what they needed. They carried the supplies from a storage closet to the entrance and counted everything again.";
  for (const scenario of snapshot.scenarios) {
    if (scenario.unit) scenario.unit = { one: "item", many: "items" };
  }
  for (const pack of snapshot.regionPacks) pack.units.length = { one: "cm", many: "cm" };
  for (const question of snapshot.questions) {
    if (question.id !== "ribbon-cut" && question.id !== "juice-left") continue;
    for (const phrasing of question.phrasings) phrasing.tokens.unshift(...context.split(" ").map(word => ({ word })));
  }
  const plan = planBook({ snapshot, book: { ...inventedRequest, pageLayout: LEVEL_7_PAGE_LAYOUT } });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return { pages: plan.pages.slice(-2), items: plan.items.filter(item => item.sheetId === sheet.id) };
}

it.skipIf(skipTypstTests())("fits long rational stories on a Solution side and a practice side", async () => {
  const { pages, items } = storyPlan();
  expect(pages.map(page => page.template)).toEqual([EXAMPLE_RATIONAL_STORY, RATIONAL_STORY_SEVEN_TEMPLATE]);
  const renderer = await openRenderer(testAssets());
  const fitted = await fitDrawnWorkbookPages(renderer, pages);
  for (const page of fitted) {
    const flows = page.regions.filter(region => region.role === "question").flatMap(region => region.ink.filter(mark => mark.kind === "flow"));
    expect(Math.max(...flows.map(mark => mark.rect.h))).toBeGreaterThan(COMPACT_STORY_FLOW);
    expect(page.regions.filter(region => region.role === "work").map(region => region.rect.h)).toEqual(Array(3).fill(COMPACT_STORY_WORK));
    expect(bottom(page.regions.filter(region => region.role === "answer").at(-1)!.rect)).toBeCloseTo(699.14, 2);
  }
  expect(checkLayout({ pages: fitted, items, drawn: await renderer.render(fitted), wholeBook: false })).toEqual([]);
});

it.skipIf(skipTypstTests())("wraps measurements as a pair while retaining separate number and unit reports", async () => {
  const { pages } = storyPlan();
  const renderer = await openRenderer(testAssets());
  const [page] = pages;
  const measurement = (source: PageModel, units: string[], widths: readonly number[] = []): PageModel => ({
    ...source,
    regions: source.regions.map(region => {
      if (region.role !== "question") return region;
      const i = Number(region.id.at(-1)) - 1;
      const unit = units[i];
      const tokens = [wordToken("Measure"), mathToken("11"), wordToken(unit)];
      return { ...region, ink: region.ink.map(mark => mark.kind === "flow"
        ? { ...mark, rect: { ...mark.rect, w: widths[i] ?? mark.rect.w }, tokens }
        : mark) };
    }),
  });
  const drawFlows = async (source: PageModel) => {
    const placed = placeTexts([source], (await renderer.report([source])).texts);
    expect(placed.problems).toEqual([]);
    return placed.flows.filter(flow => flow.region.role === "question");
  };
  const { measuredStoryLayout, ...legacy } = page;
  expect(measuredStoryLayout).toBe(true);
  for (const units of [["cm", "kg.", "L"], ["hours", "points", "books"]]) {
    const wide = await drawFlows(measurement(page, units));
    const widths = wide.map(({ pieces }) => (pieces[1].drawn.end.x + pieces[2].drawn.end.x) / 2 - pieces[0].drawn.start.x);
    const split = await drawFlows(measurement(legacy, units, widths));
    const joined = await drawFlows(measurement(page, units, widths));
    for (const flow of split) {
      const [, value, unit] = flow.pieces;
      expect(unit.drawn.start.y).toBeGreaterThan(value.drawn.start.y);
      expect(wrappedUnits({ ...flow, page })).toEqual([`11 ${unit.text} must stay on one line`]);
    }
    for (const flow of joined) {
      const [word, value, unit] = flow.pieces;
      expect(value.text).toBe("11");
      expect(value.drawn.start.y).toBeGreaterThan(word.drawn.start.y);
      expect(unit.drawn.start.y).toBeCloseTo(value.drawn.start.y, 3);
      expect(wrappedUnits(flow)).toEqual([]);
    }
  }
});
