import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { EXAMPLE_WORKING_MATH, EXAMPLE_WORKING_STORIES, FULL_WIDTH_MATH, PRINT_RULES, WORKING_MATH } from "../contract";
import inventedStories from "../fixtures/snapshot-invented-topic.json";
import { WORKSHEET_MATH_GAP, worksheetMathInkRect } from "./worksheet-math-ink";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";

const side = (id: string, shape: string, expressions: string[]) => ({
  template: FULL_WIDTH_MATH,
  instruction: "Calculate. Show your working.",
  rows: [{ id, shape, items: expressions.length, limits: { expressions } }],
});
const mixedDecimals = side("mixed-decimals", "decimal.expression", [
  "(0.2 + 1/5) × 3/4", "(0.4 - 1/5) ÷ 2/3", "(1/2 + 0.25) × 4/5", "0.25 + 2/3 × 3/5",
]);
const conversion = {
  id: "mixed-conversion", shape: "frac.to-mixed", items: 1,
  limits: { bottom: { min: 2, max: 5 }, whole: { min: 1, max: 3 }, wholeAnswer: "never", reduces: "never" },
};
const snapshot = {
  format: 1, id: "expression-practice", level: { id: "practice-level", name: "6" },
  topics: [{ id: "practice-topic", code: "6-1", title: "Exact calculations", sheets: ["practice-sheet"] }],
  sheets: [{
    id: "practice-sheet", firstPage: 1,
    front: side("grouped-fractions", "frac.expression", [
      "(1/2 + 1/3) × 3/5", "(1/3 + 1/6) ÷ 1/2", "(2/3 - 1/6) × 4/5",
      "(3/4 - 1/4) × (2/3 + 1/6)", "1/4 + (1/5 + 1/10) × 2/3", "3/4 - (1/3 - 1/6)",
    ]),
    back: { ...mixedDecimals, rowOrder: "authored", rows: [conversion, ...mixedDecimals.rows] },
  }],
};

function withSolution() {
  const [sheet] = snapshot.sheets;
  const front = { ...sheet.front, template: EXAMPLE_WORKING_MATH,
    authoredExample: { equation: "(1/2 + 1/6) × 3/4 = 1/2", explanation: "Add in the parentheses. Then multiply." } };
  const back = { ...sheet.back, template: WORKING_MATH };
  return { ...snapshot, sheets: [{ ...sheet, front, back }] };
}

describe("full-width expression worksheets", () => {
  it("spreads full and partial sides with separate writing space and one scan reach per answer", () => {
    const plan = planBook({ snapshot, book: {
      bookId: "expression-book", childId: "test-child",
      sheets: [{ sheetId: "practice-sheet", attempt: 1, qr: { front: "front", back: "back" } }],
    } });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    for (const page of plan.pages) {
      const items = plan.items.filter(item => item.side === page.side);
      expect(items).toHaveLength(page.side === "front" ? 6 : 5);
      for (const item of items) {
        const own = page.regions.filter(region => region.item === item.id);
        const answer = own.find(region => region.role === "answer");
        const reach = own.find(region => region.role === "reach");
        const work = own.find(region => region.role === "work");
        if (!answer || !reach || !work) throw new Error(`Missing regions for ${item.id}`);
        expect(work.rect.y).toBeGreaterThanOrEqual(reach.rect.y + reach.rect.h);
        const [part] = item.answer.parts;
        expect(matchAnswer(part.value, part)?.result).toBe("right");
        expect(matchAnswer("0", part)?.result).toBe("wrong");
      }
      const last = page.regions.filter(region => region.role === "work").at(-1);
      expect(last && last.rect.y + last.rect.h).toBeCloseTo(700);
    }
  });

  it("keeps the worked panel above six rows and aligns the visible equals signs four points from the outline", () => {
    const plan = planBook({
      snapshot: withSolution(),
      book: { bookId: "opener-proof", childId: "test-child", sheets: [
        { sheetId: "practice-sheet", attempt: 1, qr: { front: "front", back: "back" } },
      ] },
    });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    for (const page of plan.pages) {
      const panel = page.regions.find(region => region.role === "example");
      if (page.side === "front") expect(panel?.ink.some(ink => ink.kind === "text" && ink.text === "Solution")).toBe(true);
      const answers = page.regions.filter(region => region.role === "answer");
      expect(answers).toHaveLength(page.side === "front" ? 6 : 5);
      expect(new Set(answers.map(answer => answer.rect.x)).size).toBe(1);
      for (const work of page.regions.filter(region => region.role === "work")) {
        expect(work.rect.h).toBeGreaterThanOrEqual(2 * PRINT_RULES.workLine);
      }
      for (const answer of answers) {
        const prompt = page.regions.find(region => region.role === "question" && region.item === answer.item);
        const equals = prompt?.ink.at(-1);
        if (!equals || equals.kind !== "text" || equals.text !== "=") throw new Error("Missing equals sign");
        const ink = worksheetMathInkRect(equals);
        expect(answer.rect.x - PRINT_RULES.answer.outline / 2 - ink.x - ink.w).toBeCloseTo(WORKSHEET_MATH_GAP, 5);
      }
    }
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI)))("draws a Solution panel above whole-quantity stories", async () => {
    const story = inventedStories.sheets.find(sheet => sheet.id === "story-problems-1");
    if (!story) throw new Error("Missing invented stories");
    const front = { ...story.front, template: EXAMPLE_WORKING_STORIES,
      authoredExample: { equation: "28 × 1/2 = 14", explanation: "Multiply the whole amount by the fraction." } };
    const input = { ...inventedStories, topics: inventedStories.topics.map(topic => ({ ...topic, sheets: [story.id] })), sheets: [{ ...story, firstPage: 1, front }] };
    const report = await checkBank(input, await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 60_000);

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI))).each([
    ["regular", snapshot], ["worked", withSolution()],
  ])("checks printed grouped and mixed expressions at their widest on the %s layout", async (_name, input) => {
    const report = await checkBank(input, await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 60_000);
});
