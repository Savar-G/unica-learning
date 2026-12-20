import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { checkPage } from "../checks/page-rules";
import { EXAMPLE_MODEL_STORIES, PRINT_RULES, WORKED_MODEL_STORIES, WORKED_STORY_PAIRS } from "../contract";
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
  format: 1, id: "story-pair-practice", level: { id: "practice-level", name: "8" },
  topics: [{ id: "story-topic", code: "8-11", title: "Application of Equations 2", sheets: ["story-pair"] }],
  sheets: [{ id: "story-pair", firstPage: 219, front: side("book-fair", bookFair), back: side("club-sale", clubSale) }],
};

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

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("prints both captions and reads the counts independently from the story", async () => {
    const result = await checkBank(snapshot, await openRenderer(testAssets()), { seeds: 2, requireFullPage: true });
    expect(result.problems).toEqual([]);
    expect(result.coverageFindings).toEqual([]);
  });
});

it("fits an exact mixed-number solution in its own model story box", () => {
  const model = (id: string) => ({
    template: WORKED_MODEL_STORIES, instruction: "Write and solve the model.",
    rows: [{ id, shape: "word.linear-model", items: 1,
      limits: { stories: [{ setup: "Two counters compare stacks.", first: "3x + 2", second: "10", relation: "equal" }] } }],
  });
  const result = planBook({
    snapshot: { ...snapshot, sheets: [{ ...snapshot.sheets[0], front: model("model-front"), back: model("model-back") }] },
    book: { bookId: "model-proof", childId: "test-child",
      sheets: [{ sheetId: "story-pair", attempt: 1, qr: { front: "front", back: "back" } }],
    },
  });
  if (!result.ok) throw new Error(result.problems.join("\n"));
  expect(result.items[0].answer.parts[1].value).toBe("2 2/3");
  const boxes = result.pages[0].regions.filter(region => region.role === "answer");
  expect(boxes.map(box => box.part)).toEqual(["blank-1", "x"]);
  expect(boxes[1].rect.w).toBeGreaterThanOrEqual(PRINT_RULES.answer.extra + 5 * PRINT_RULES.answer.perCharacter);
});

it("prints a fixed story Solution above separately marked model and value boxes", () => {
  const authoredExample = {
    story: "A librarian takes 6 books off a cart. There are 19 books left. How many books were on the cart?",
    equation: "x - 6 = 19, x = 25",
    explanation: "Add 6 to both sides.",
    at: { x: 25 },
  };
  const model = {
    template: EXAMPLE_MODEL_STORIES, instruction: "Write and solve the model.",
    authoredExample,
    rows: [{ id: "practice", shape: "word.linear-model", items: 1,
      limits: { stories: [{ setup: "library-cart", first: "x - 8", second: "12", relation: "equal" }] } }],
  };
  const result = planBook({
    snapshot: { ...snapshot, sheets: [{ ...snapshot.sheets[0], front: model }] },
    book: { bookId: "model-proof", childId: "test-child",
      sheets: [{ sheetId: "story-pair", attempt: 1, qr: { front: "front", back: "back" } }],
    },
  });
  if (!result.ok) throw new Error(result.problems.join("\n"));
  const [page] = result.pages;
  const example = page.regions.find(region => region.role === "example")!;
  expect(example.ink.map(ink => ink.kind === "text" ? ink.text : "").join(" ")).toContain("Add 6 to both sides.");
  expect(page.regions.find(region => region.role === "slot")!.rect.y).toBeGreaterThan(example.rect.y + example.rect.h);
  expect(result.items[0].answer.parts.map(part => part.value)).toEqual(["x-8 = 12", "20"]);
  expect(page.regions.filter(region => region.role === "answer").map(region => region.part)).toEqual(["blank-1", "x"]);
});
