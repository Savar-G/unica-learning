import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { bookCheckInput, PART_OF_BOOK, planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { checkBook } from "../checks/book-checks";
import type { Rect } from "../contract";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { fitDrawnWorkbookPages } from "./row-fit";

const worksheet = "columns-2x3-wide";
const side = (id: string, template = worksheet) => ({
  template, instruction: "Multiply. Show both partial products.",
  rows: [{ id, shape: "mul.column-two-digit", items: 6, limits: {
    a: { min: 136, max: 148 }, b: { min: 23, max: 26 }, product: { min: 3000, max: 4000 },
    onesRowCarries: { min: 0, max: 3 }, tensRowCarries: { min: 0, max: 3 }, addingRowsCarries: { min: 0, max: 3 },
    digit: { min: 1, max: 9 }, topEndsInZero: "never", bottomEndsInZero: "never", middleDigitZero: "never",
  } }],
});
const snapshot = {
  format: 1, id: "column-practice", level: { id: "practice-level", name: "6" },
  topics: [{ id: "practice-topic", code: "6-1", title: "Written multiplication", sheets: ["practice-sheet"] }],
  sheets: [{ id: "practice-sheet", firstPage: 1, front: side("front-columns"), back: side("back-columns") }],
};

// The topic opener works a Solution (rules for every workbook, 2026-12-13), which moves its stacks down. An earlier
// sheet takes the opener, so the sheet measured here is the full six-stack worksheet.
const opener = { ...snapshot.sheets[0], id: "opener-sheet", firstPage: 101,
  front: { ...side("opener-front", "example-columns-wide-2x3"), authoredExample: { equation: "24 × 13 = 312", explanation: "Multiply by the ones, then the tens, and add." } },
  back: { ...side("opener-back", "example-columns-wide-2x3"), authoredExample: { equation: "32 × 21 = 672", explanation: "Multiply by the ones, then the tens, and add." } } };

function columnPlan(template = worksheet) {
  const plan = planBook({
    snapshot: { ...snapshot, topics: [{ ...snapshot.topics[0], sheets: ["opener-sheet", "practice-sheet"] }],
      sheets: [opener, { ...snapshot.sheets[0], front: side("front-columns", template), back: side("back-columns", template) }] },
    book: { bookId: "column-book", childId: "test-child", sheets: [
      { sheetId: "opener-sheet", attempt: 1, qr: { front: "opener-front", back: "opener-back" } },
      { sheetId: "practice-sheet", attempt: 1, startsDay: true, qr: { front: "front", back: "back" } },
    ] },
  });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return { whole: plan, pages: plan.pages.filter(page => page.sheetId === "practice-sheet"),
    items: plan.items.filter(item => item.sheetId === "practice-sheet") };
}

describe("six wide column stacks", () => {
  it("spreads both sets of stacks down the page with a reach and working area at every answer", () => {
    const plan = columnPlan();
    for (const page of plan.pages) {
      const items = plan.items.filter(item => item.side === page.side);
      expect(items).toHaveLength(6);
      for (const item of items) {
        const own = page.regions.filter(region => region.item === item.id);
        expect(own.filter(region => region.role === "reach")).toHaveLength(1);
        expect(own.filter(region => region.role === "work")).toHaveLength(1);
        expect(item.steps.slice(0, 2).every(step => step.text.includes(" × "))).toBe(true);
        const [part] = item.answer.parts;
        expect(matchAnswer(part.value, part)?.result).toBe("right");
        expect(matchAnswer("0", part)?.result).toBe("wrong");
      }
    }
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("checks the finished row positions and rejects a two-point shift", async () => {
    const plan = columnPlan();
    const reference = columnPlan("columns-2x4-wide");
    const renderer = await openRenderer(testAssets());
    const pages = await fitDrawnWorkbookPages(renderer, plan.pages);
    const dimensions = (page: (typeof pages)[number]) => page.regions
      .filter(({ role }) => role === "answer" || role === "reach" || role === "work")
      .map(({ role, rect }) => [role, rect.w, rect.h]);
    for (const [index, page] of pages.entries()) {
      expect(page.regions.filter(({ role }) => role === "answer").map(({ rect }) => rect.y))
        .toEqual([173, 173, 383, 383, 593, 593]);
      expect(dimensions(page)).toEqual(dimensions(reference.pages[index]));
    }
    const openerPages = await fitDrawnWorkbookPages(renderer, plan.whole.pages.filter(page => page.sheetId === "opener-sheet"));
    const finished = async (drawnPages: typeof pages) => {
      const book = [...openerPages, ...drawnPages];
      return checkBook(bookCheckInput({ ...plan.whole, pages: book }, await renderer.render(book), PART_OF_BOOK));
    };
    expect(await finished(pages)).toEqual([]);

    const [front] = pages;
    const items = plan.items.filter(item => item.side === front.side);
    const movedItems = new Set(items.slice(2, 4).map(item => item.id));
    const move = (rect: Rect): Rect => ({ ...rect, y: rect.y + 2 });
    const shifted = { ...front, regions: front.regions.map(region => region.item && movedItems.has(region.item) ? {
      ...region, rect: move(region.rect), ink: region.ink.map(mark => ({ ...mark, rect: move(mark.rect) })),
    } : region) };
    const findings = await finished([shifted, ...pages.slice(1)]);
    expect(findings).toEqual(expect.arrayContaining(["slot-3", "slot-4"].map(slot => expect.objectContaining({
      check: "level", rule: "page-template", slot,
    }))));
  }, 30_000);

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("prints the widest stacks and passes full-page coverage", async () => {
    const report = await checkBank(snapshot, await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 60_000);
});
