import { describe, expect, it } from "vitest";
import { checkBank } from "../build/check-bank";
import { LEVEL_6_PAGE_LAYOUT } from "../build/book-input";
import { buildBook, PART_OF_BOOK, planBook } from "../build/build-book";
import { EXAMPLE_WORKING_MATH, EXAMPLE_WORKING_MIXED, WORKING_MIXED } from "../contract";
import { TRIPLE_REWRITE_TEMPLATE } from "../layout/fraction-rewrite-place";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";

const limitsForColumns = {
  digits: { min: 2, max: 2 }, a: { min: 11, max: 19 }, b: { min: 2, max: 4 },
  carries: { min: 0, max: 1 }, carryIntoTens: { min: 0, max: 3 }, carryIntoHundreds: { min: 0, max: 0 },
  carryIntoThousands: { min: 0, max: 0 }, product: { min: 22, max: 76 }, zeroInProduct: "allowed", wholeTens: "allowed",
};
const models = {
  stack: { shape: "mul.column", items: 2, limits: limitsForColumns },
  math: { shape: "decimal.from-fraction", items: 2, limits: { expressions: ["1/20", "1/4", "1/5", "1/8", "11/25", "12/25", "13/20", "2/5", "3/20", "3/4", "3/8", "5/8", "7/20", "7/8", "9/20", "9/25"] } },
  rewrite: { shape: "frac.rewrite-three", items: 2, limits: { triples: ["1/2, 1/5, 7/20", "1/2, 2/3, 3/5", "1/3, 2/5, 1/6", "1/3, 3/4, 4/5", "1/4, 5/6, 3/8", "1/5, 3/7, 2/3", "1/6, 4/9, 5/12", "2/3, 1/7, 5/14", "2/5, 3/8, 7/10", "2/9, 1/2, 4/5", "3/10, 5/6, 4/15", "3/4, 2/7, 3/5", "3/7, 1/2, 5/6", "5/9, 1/4, 7/12"] } },
};
const side = (id: string, order: readonly (keyof typeof models)[]) => ({
  template: WORKING_MIXED, instruction: "Calculate. Show your working.", rowOrder: "authored",
  rows: order.map(kind => ({ ...models[kind], id: id + "-" + kind })),
});
const snapshot = {
  format: 1, id: "mixed-practice", level: { id: "arithmetic-six", name: "6" },
  topics: [{ id: "mixed-topic", code: "6-4", title: "Exact calculations", sheets: ["mixed-sheet"] }],
  sheets: [{ id: "mixed-sheet", firstPage: 1, front: side("front", ["math", "stack", "rewrite"]), back: side("back", ["stack", "rewrite", "math"]) }],
};

const introSide = (id: string, kind: keyof typeof models) => ({
  template: WORKING_MIXED, instruction: "Calculate. Show your working.", rows: [{ ...models[kind], id, items: 4 }],
});
const introMath = (id: string, worked: string) => ({
  ...introSide(id, "math"), template: EXAMPLE_WORKING_MATH,
  authoredExample: { equation: worked, explanation: "Write the fraction in hundredths first." },
});
const introStack = (id: string) => ({ ...introSide(id, "stack"), template: "example-columns-2x3",
  rows: [{ ...models.stack, id, items: 6 }] });
const introRewrite = (id: string) => ({ ...introSide(id, "rewrite"), template: TRIPLE_REWRITE_TEMPLATE,
  rows: [{ ...models.rewrite, id, items: 6 }] });
const intro = [
  { id: "intro-sheet", firstPage: 101, front: introMath("intro-math", "9/10 = 0.9"), back: introStack("intro-stack") },
  { id: "intro-rewrite-sheet", firstPage: 103, front: introRewrite("intro-rewrite"), back: introSide("intro-again", "stack") },
];
const introduced = (sheet: typeof snapshot.sheets[number]) => ({
  ...snapshot, topics: [{ ...snapshot.topics[0], sheets: [...intro.map(x => x.id), sheet.id] }], sheets: [...intro, sheet],
});
const introducedBook = (bookId: string) => ({ bookId, childId: "test-child",
  sheets: [...intro.map(x => x.id), "mixed-sheet"].map(sheetId => ({ sheetId, attempt: 1, qr: { front: sheetId + "-front", back: sheetId + "-back" } })) });

const alternatingSide = (id: string, order: readonly ("stack" | "math")[]) => ({
  template: WORKING_MIXED, instruction: "Calculate. Show your working.", rowOrder: "authored",
  rows: order.map((kind, i) => ({ ...models[kind], id: id + "-" + i, items: 1 })),
});

describe("mixed working worksheets", () => {
  it("retains the authored question order and places neighboring stacks together", () => {
    const result = planBook({ snapshot: introduced(snapshot.sheets[0]), book: introducedBook("mixed-worksheet") });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    for (const page of result.pages.filter(page => page.sheetId === "mixed-sheet")) {
      const items = result.items.filter(item => item.sheetId === page.sheetId && item.side === page.side);
      const stems = items.map(item => item.rowId.slice(page.side.length + 1));
      expect(stems).toEqual(page.side === "front" ? ["math", "math", "stack", "stack", "rewrite", "rewrite"]
        : ["stack", "stack", "rewrite", "rewrite", "math", "math"]);
      const stackIds = new Set(items.filter(item => item.face.kind === "column").map(item => item.id));
      const stacks = page.regions.filter(region => region.role === "slot" && region.item && stackIds.has(region.item));
      expect(stacks).toHaveLength(2);
      expect(stacks[0].rect.y).toBe(stacks[1].rect.y);
      expect(stacks[0].rect.x + stacks[0].rect.w).toBeLessThan(stacks[1].rect.x);
      expect(page.regions.filter(region => region.role === "answer")).toHaveLength(10);
      expect(page.regions.filter(region => region.role === "reach")).toHaveLength(10);
    }
  });

  it("uses one row per question for the Level 6 mixed layout", () => {
    const result = planBook({
      snapshot: introduced(snapshot.sheets[0]),
      book: { ...introducedBook("mixed-level-six"), pageLayout: LEVEL_6_PAGE_LAYOUT },
    });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    for (const page of result.pages.filter(page => page.sheetId === "mixed-sheet")) {
      const slots = page.regions.filter(region => region.role === "slot");
      expect(slots).toHaveLength(6);
      expect(new Set(slots.map(slot => slot.rect.y)).size).toBe(6);
    }
  });

  it("fits a Solution above mixed practice with all answer regions", () => {
    const [sheet] = snapshot.sheets;
    const front = {
      ...side("front", ["math", "rewrite"]),
      template: EXAMPLE_WORKING_MIXED,
      authoredExample: { equation: "1/4 = 5/20", explanation: "Multiply both terms by five." },
    };
    const result = planBook({
      snapshot: introduced({ ...sheet, front }),
      book: { ...introducedBook("mixed-level-six-worked"), pageLayout: LEVEL_6_PAGE_LAYOUT },
    });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const page = result.pages.find(page => page.sheetId === "mixed-sheet" && page.side === "front")!;
    const panel = page.regions.find(region => region.role === "example")!;
    const slots = page.regions.filter(region => region.role === "slot");
    expect(slots).toHaveLength(4);
    expect(slots.every(slot => slot.rect.y > panel.rect.y + panel.rect.h)).toBe(true);
    expect(page.regions.filter(region => region.role === "answer")).toHaveLength(8);
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI)))("checks mixed worksheets in print", async () => {
    const report = await checkBank(introduced(snapshot.sheets[0]), await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 60_000);

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI)))("fits six alternated stacks and equations in print", async () => {
    const [sheet] = snapshot.sheets;
    const mixed = introduced({
      ...sheet,
      front: alternatingSide("front", ["stack", "math", "stack", "math", "stack", "math"]),
      back: alternatingSide("back", ["math", "stack", "math", "stack", "math", "stack"]),
    });
    const book = await buildBook({ snapshot: mixed, book: introducedBook("mixed-alternating") }, await openRenderer(testAssets()), PART_OF_BOOK);
    if (book.status !== "built") throw new Error(book.problems.join("\n"));
    const pages = book.pages.filter(({ model }) => model.sheetId === "mixed-sheet");
    expect(pages).toHaveLength(2);
    for (const { model } of pages) {
      const stacks = book.items.filter(item => item.sheetId === model.sheetId && item.side === model.side && item.face.kind === "column");
      expect(stacks).toHaveLength(3);
      for (const { id } of stacks) {
        const slot = model.regions.find(region => region.item === id && region.role === "slot");
        const work = model.regions.find(region => region.item === id && region.role === "work");
        if (!slot || !work) throw new Error("Missing column slot or writing area");
        expect(work.rect.y + work.rect.h).toBeCloseTo(slot.rect.y + slot.rect.h);
      }
    }
  }, 60_000);
});
