import { expect, it } from "vitest";
import { v2MarkingRegions } from "@/lib/scan-marking-regions";
import { readV2Region, v2ItemResult } from "@/lib/scan-marking-v2";
import { printedPixels } from "@/lib/workbook-print-layout";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import { checkPage } from "@/lib/workbook-v2/checks/page-rules";
import { storyAnswerProblem } from "@/lib/workbook-v2/checks/story-answers";
import { FULL_BOOK_SNAPSHOT as invented } from "./full-book";

function practice(template: string, each = 2382, groups = 5, maxEach = each) {
  const slots = { each: { min: each, max: each }, groups: { min: groups, max: groups } };
  const questions = ["first", "second", "third"].map(id => ({ ...invented.questions[0], slots, id }));
  const side = (id: string) => ({
    template, instruction: "Read each story. Write the answer in the box.",
    rows: [{ id, shape: "story", items: 3, limits: { questions: questions.map(q => q.id) } }],
  });
  const snapshot = {
    format: 1, id: "wide-stories", level: { id: "level-three", name: "3" },
    topics: [{ id: "products", code: "3-11", title: "Products", sheets: ["sheet-ten"] }],
    sheets: [{ id: "sheet-ten", firstPage: 1, front: side("front-stories"), back: side("back-stories") }],
    defaultRegion: invented.defaultRegion, regionPacks: invented.regionPacks, questions,
    scenarios: [{ ...invented.scenarios[0], quantityLimits: { ...slots, each: { min: 1, max: maxEach } } }],
  };
  const book = { bookId: "practice", childId: "test-child", sheets: [{ sheetId: "sheet-ten", attempt: 1, qr: { front: "front", back: "back" } }] };
  return planBook({ snapshot, book });
}

const wide = "stories-1x3-wide-answer";

it("keeps the level's scenario limits when the answer box is wider", () => {
  const plan = practice(wide, 2382, 5, 1660);
  if (plan.ok) throw new Error("Accepted a quantity above the scenario limit");
  expect(plan.problems.join("\n")).toContain('the slot "each" and the limits of the scenario "bakery-boxes" have no number in common');
});

it("keeps a five-digit product in one printed and scannable story box on both sides", () => {
  const plan = practice(wide);
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  expect(plan.items).toHaveLength(6);
  for (const page of plan.pages) {
    expect(checkPage(page, plan.items)).toEqual([]);
    for (const item of plan.items.filter(item => item.side === page.side)) {
      const own = page.regions.filter(region => region.item === item.id);
      expect(storyAnswerProblem(item, own)).toBeNull();
      expect(item.answer.parts).toEqual([{ name: "answer", kind: "quantity", value: "11910", unit: "muffins" }]);
      const areas = own.filter(region => region.role === "answer");
      const reaches = own.filter(region => region.role === "reach");
      expect(areas).toHaveLength(1);
      expect(reaches).toHaveLength(1);
      expect(areas[0].rect.w).toBeCloseTo(86.4);
      expect(areas[0].rect.h).toBe(51);
      const image = { width: 1224, height: 1584 };
      const box = printedPixels(areas[0].rect, page.size, image);
      const reach = printedPixels(reaches[0].rect, page.size, image);
      const regions = v2MarkingRegions({
        package: null, regions: [{ id: "answer", kind: "box", box, reach }],
        v2: { itemId: item.id, sheetId: "sheet-ten", snapshotId: "wide-stories", attempt: 1, parts: item.answer.parts },
      });
      expect(regions).toHaveLength(1);
      const [region] = regions;
      if (region.kind !== "v2-answer") throw new Error("Missing story answer");
      expect(region.box.width).toBeCloseTo(172.8);
      expect(region.printedReach).toEqual(reach);
      const mark = (text: string) => v2ItemResult(item.answer.parts, [readV2Region(region, { state: "written", issue: null }, text, null)]);
      expect(mark("11910")).toBe("right");
      expect(mark("11911")).toBe("wrong");
      expect(mark("1191")).toBe("wrong");
    }
  }
});

it.each([
  ["stories-1x3", 2382, 5, 4],
  [wide, 5000, 20, 5],
] as const)("enforces the capacity of %s", (template, each, groups, capacity) => {
  const plan = practice(template, each, groups);
  if (plan.ok) throw new Error("Oversized product was admitted");
  expect(plan.problems.join("\n")).toContain(`needs ${capacity + 1} characters in an answer and the template "${template}" has ${capacity}`);
});
