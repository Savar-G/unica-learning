import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { FULL_WIDTH_MATH } from "../contract";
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

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("checks printed grouped and mixed expressions at their widest", async () => {
    const report = await checkBank(snapshot, await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 60_000);
});
