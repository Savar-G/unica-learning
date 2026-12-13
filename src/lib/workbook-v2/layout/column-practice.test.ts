import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";

const worksheet = "columns-2x3-wide";
const side = (id: string) => ({
  template: worksheet, instruction: "Multiply. Show both partial products.",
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

describe("six wide column stacks", () => {
  it("spreads both sets of stacks down the page with a reach and working area at every answer", () => {
    const plan = planBook({ snapshot, book: {
      bookId: "column-book", childId: "test-child", sheets: [
        { sheetId: "practice-sheet", attempt: 1, qr: { front: "front", back: "back" } },
      ],
    } });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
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

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("prints the widest stacks and passes full-page coverage", async () => {
    const report = await checkBank(snapshot, await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 60_000);
});
