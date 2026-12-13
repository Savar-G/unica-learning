import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { checkBank } from "../build/check-bank";
import { planBook } from "../build/build-book";
import { TRIPLE_REWRITE_TEMPLATE } from "../layout/fraction-rewrite-place";
import { openRenderer } from "../render/typst";
import { triples } from "../testing/registrations/frac-rewrite-three";
import { skipTypstTests, testAssets } from "../testing/typst";
import { fractionRewriteThree } from "./fraction-rewrite";

const side = (id: string) => ({
  template: TRIPLE_REWRITE_TEMPLATE, instruction: "Write each fraction over the given common denominator.",
  rows: [{ id, shape: fractionRewriteThree.id, items: 6, limits: { triples: triples.slice(0, 6).map(x => x.source) } }],
});
const snapshot = {
  format: 1, id: "rewrite-practice", level: { id: "arithmetic-six", name: "6" },
  topics: [{ id: "rewrite-topic", code: "6-4", title: "Common denominators", sheets: ["rewrite-sheet"] }],
  sheets: [{ id: "rewrite-sheet", firstPage: 1, front: side("front-rewrites"), back: side("back-rewrites") }],
};

describe("three-fraction rewrites", () => {
  it("gives each numerator a markable answer box and a separate reach", () => {
    const result = planBook({ snapshot, book: {
      bookId: "rewrite-proof", childId: "test-child",
      sheets: [{ sheetId: "rewrite-sheet", attempt: 1, startsDay: true, qr: { front: "front", back: "back" } }],
    } });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    for (const page of result.pages) {
      expect(page.regions.filter(region => region.role === "answer")).toHaveLength(18);
      expect(page.regions.filter(region => region.role === "reach")).toHaveLength(18);
    }
    const example = result.items.find(item => item.answer.parts.some(part => part.value.length === 4));
    if (!example) throw new Error("Missing four-digit numerator");
    expect(example.answer.parts.map(part => part.value)).toEqual(["1615", "2128", "2992"]);
    for (const part of example.answer.parts) {
      expect(matchAnswer(part.value, part)?.result).toBe("right");
      expect(matchAnswer(String(Number(part.value) + 1), part)?.result).toBe("wrong");
    }
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI)))("checks the finished four-digit terms on paper", async () => {
    const report = await checkBank(snapshot, await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 60_000);
});
