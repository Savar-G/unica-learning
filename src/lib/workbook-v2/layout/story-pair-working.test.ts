import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { checkPage } from "../checks/page-rules";
import { WORKED_STORY_PAIRS } from "../contract";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";

const bookFair = { setting: "book fair", first: "lined notebooks", second: "sketch notebooks", count: 24, total: 92, firstPrice: 3, secondPrice: 5 };
const clubSale = { setting: "club booth", first: "large badges", second: "small badges", count: 21, total: 62, firstPrice: 4, secondPrice: 2 };
const side = (id: string, story: typeof bookFair) => ({
  template: WORKED_STORY_PAIRS,
  instruction: "Write and solve two equations for each story.",
  rows: [{ id, shape: "word.count-and-total", items: 1, limits: { stories: [story] } }],
});
const snapshot = {
  format: 1, id: "story-pair-practice", level: { id: "practice-level", name: "8", contentRules: "source-content-v1" },
  topics: [{ id: "story-topic", code: "8-11", title: "Application of Equations 2", sheets: ["story-pair"] }],
  sheets: [{ id: "story-pair", firstPage: 219, front: side("book-fair", bookFair), back: side("club-sale", clubSale) }],
};

describe("stories with two quantity boxes", () => {
  it("makes both quantities independently scannable and excludes the working", () => {
    // Rules for every workbook, every level (2026-12-13) put a Solution on a new opener. This layout has no approved example
    // sheet, so a new book refuses it as an opener. This check measures the practice layout.
    const input = { snapshot, book: { bookId: "story-book", childId: "test-child",
      sheets: [{ sheetId: "story-pair", attempt: 1, qr: { front: "front", back: "back" } }],
    } };
    expect(planBook(input)).toMatchObject({ ok: false, problems: [expect.stringContaining("cannot provide an unused worked Solution")] });
    const result = planBook(input, undefined, undefined, { legacyContent: true });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.items.map(item => item.answer.parts.map(part => part.value))).toEqual([["14", "10"], ["10", "11"]]);
    for (const page of result.pages) {
      const item = result.items.find(item => item.side === page.side)!;
      expect(checkPage(page, [item])).toEqual([]);
      const work = page.regions.find(region => region.role === "work")!;
      const reaches = page.regions.filter(region => region.role === "reach");
      expect(reaches.map(region => region.part)).toEqual(["blank-1", "blank-2"]);
      for (const [i, part] of item.answer.parts.entries()) {
        expect(matchAnswer(part.value, part)?.result).toBe("right");
        expect(matchAnswer(`${part.value} ${part.unit}`, part)?.result).toBe("right");
        expect(matchAnswer(item.answer.parts[1 - i].value, part)?.result).toBe("wrong");
        expect(work.rect.y + work.rect.h).toBeLessThan(reaches[i].rect.y);
      }
    }
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("prints both captions and reads the counts independently from the story", async () => {
    const result = await checkBank(snapshot, await openRenderer(testAssets()), { seeds: 2, requireFullPage: true });
    expect(result.problems).toEqual([]);
    expect(result.coverageFindings).toEqual([]);
  });
});
