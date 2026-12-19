import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { validateSnapshot } from "../bank/snapshot";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { checkPage } from "../checks/page-rules";
import { questionRows } from "../checks/printed-answers";
import { FRACTION_STORY_PAIRS, STORY_PAIR_EXAMPLE, STORY_PAIR_REVIEW, WORKED_STORY_PAIRS } from "../contract";
import { openRenderer } from "../render/typst";
import { wordTwoSpeeds } from "../shapes/word-two-speeds";
import { wordCountAndTotal } from "../shapes/word-count-and-total";
import { skipTypstTests, testAssets } from "../testing/typst";

const bookFair = { setting: "book fair", first: "lined notebooks", second: "sketch notebooks", count: 24, total: 92, firstPrice: 3, secondPrice: 5 };
const clubSale = { setting: "club booth", first: "large badges", second: "small badges", count: 21, total: 62, firstPrice: 4, secondPrice: 2 };
const side = (id: string, story: typeof bookFair) => ({
  template: WORKED_STORY_PAIRS,
  instruction: "Write and solve two equations for each story.",
  rows: [{ id, shape: "word.count-and-total", items: 1, limits: { stories: [story] } }],
});
const snapshot = {
  format: 1, id: "story-pair-practice", level: { id: "practice-level", name: "8" },
  topics: [{ id: "story-topic", code: "8-11", title: "Application of Equations 2", sheets: ["story-pair"] }],
  sheets: [{ id: "story-pair", firstPage: 219, front: side("book-fair", bookFair), back: side("club-sale", clubSale) }],
};
const weightStories = [
  { setting: "tool shelf", first: "short bolts", second: "long bolts", count: 14, total: 67, firstWeight: 3, secondWeight: 8 },
  { setting: "paint cabinet", first: "red caps", second: "blue caps", count: 20, total: 73, firstWeight: 3, secondWeight: 4 },
  { setting: "craft table", first: "glass tiles", second: "stone tiles", count: 15, total: 119, firstWeight: 7, secondWeight: 9 },
];
const weightedSide = (id: string, template: string, items: number) => ({
  template, instruction: "Use the count and the weight to find how many of each.",
  rows: [{ id, shape: "word.count-and-total", items, limits: { stories: weightStories } }],
});
const weightSnapshot = { ...snapshot, sheets: [{
  ...snapshot.sheets[0],
  front: { ...weightedSide("weight-example", STORY_PAIR_EXAMPLE, 2),
    authoredExample: { equation: "5 × 13 - 53 = 2 × 6", explanation: "Six light pieces each save 2 g." } },
  back: weightedSide("weight-review", STORY_PAIR_REVIEW, 3),
}] };

describe("stories with two quantity boxes", () => {
  it("makes both quantities independently scannable and excludes the working", () => {
    const result = planBook({ snapshot, book: { bookId: "story-book", childId: "test-child",
      sheets: [{ sheetId: "story-pair", attempt: 1, qr: { front: "front", back: "back" } }],
    } });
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

  it("uses the approved opening only on the first attempt and validates both sets", () => {
    const opening = side("book-fair", bookFair);
    const firstAttemptLimits = opening.rows[0].limits;
    const repeatStory = { ...bookFair, setting: "museum shop", first: "guide books", second: "poster rolls" };
    const row = { ...opening.rows[0], firstAttemptLimits, limits: { stories: [repeatStory] } };
    const input = { ...snapshot, sheets: [{ ...snapshot.sheets[0], front: { ...opening, rows: [row] } }] };
    for (const [attempt, question] of [[1, bookFair], [2, repeatStory]] as const) {
      const plan = planBook({ snapshot: input, book: { bookId: "story-book", childId: "test-child",
        sheets: [{ sheetId: "story-pair", attempt, qr: { front: "front", back: "back" } }],
      } });
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      expect(plan.items[0].question).toEqual(question);
    }
    const duplicate = { ...input, sheets: [{ ...input.sheets[0],
      front: { ...opening, rows: [{ ...row, limits: firstAttemptLimits }] } }] };
    expect(validateSnapshot(duplicate)).toMatchObject({ ok: false,
      problems: expect.arrayContaining([expect.stringContaining("distinct from the repeat pool")]) });
  });

  it("marks each story time exactly and keeps the mixed-number answer clear of working", () => {
    const speedSide = {
      ...snapshot.sheets[0].back, template: FRACTION_STORY_PAIRS,
      rows: [{ id: "speed", shape: "word.two-speeds", items: 1, limits: { journeys: [
        { route: "model loop", firstSpeed: 4, secondSpeed: 8, hours: 2.5, distance: 14 },
      ] } }],
    };
    const input = { ...snapshot, sheets: [{ ...snapshot.sheets[0], back: speedSide }] };
    const result = planBook({ snapshot: input, book: { bookId: "speed-book", childId: "test-child",
      sheets: [{ sheetId: "story-pair", attempt: 1, qr: { front: "front", back: "back" } }],
    } });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const item = result.items.find(item => item.side === "back")!;
    const page = result.pages.find(page => page.side === "back")!;
    const rows = questionRows(page.regions.filter(region => region.item === item.id), item.face, page.template);
    expect(wordTwoSpeeds.solveAgain(rows)?.answer).toEqual(item.answer);
    expect(checkPage(page, [item])).toEqual([]);
    const [x, y] = item.answer.parts;
    expect(x.value).toBe("1 1/2");
    expect(y.value).toBe("1");
    expect(matchAnswer("x = 1.50", x)?.result).toBe("right");
    expect(matchAnswer("6/4", x)).toMatchObject({ result: "right", note: "mixed" });
    expect(matchAnswer("1.50", y)?.result).toBe("wrong");
    const work = page.regions.find(region => region.role === "work")!;
    for (const reach of page.regions.filter(region => region.role === "reach")) {
      expect(work.rect.y + work.rect.h).toBeLessThan(reach.rect.y);
    }
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("prints both captions and reads the counts independently from the story", async () => {
    const result = await checkBank(snapshot, await openRenderer(testAssets()), { seeds: 2, requireFullPage: true });
    expect(result.problems).toEqual([]);
    expect(result.coverageFindings).toEqual([]);
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("prints a worked weight opener and three independently read recall questions", async () => {
    const result = planBook({ snapshot: weightSnapshot, book: { bookId: "weight-book", childId: "test-child",
      sheets: [{ sheetId: "story-pair", attempt: 1, qr: { front: "front", back: "back" } }],
    } });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.pages[0].regions.some(region => region.role === "example")).toBe(true);
    expect(result.items.filter(item => item.side === "back")).toHaveLength(3);
    for (const page of result.pages) for (const item of result.items.filter(it => it.side === page.side)) {
      const rows = questionRows(page.regions.filter(region => region.item === item.id), item.face, page.template);
      expect(wordCountAndTotal.solveAgain(rows)?.answer).toEqual(item.answer);
      expect(wordCountAndTotal.solveAgain([rows[0], rows[2], rows[1]])).toBeNull();
    }
    const strict = await checkBank(weightSnapshot, await openRenderer(testAssets()), { seeds: 4, requireFullPage: true });
    expect(strict.problems).toEqual([]);
    expect(strict.coverageFindings).toEqual([]);
  });
});
