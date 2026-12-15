import { describe, expect, it } from "vitest";
import { checkBank } from "../build/check-bank";
import { buildBook, PART_OF_BOOK, planBook } from "../build/build-book";
import { WORKING_MIXED } from "../contract";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";

const limitsForColumns = {
  digits: { min: 2, max: 2 }, a: { min: 11, max: 19 }, b: { min: 2, max: 4 },
  carries: { min: 0, max: 1 }, carryIntoTens: { min: 0, max: 3 }, carryIntoHundreds: { min: 0, max: 0 },
  carryIntoThousands: { min: 0, max: 0 }, product: { min: 22, max: 76 }, zeroInProduct: "allowed", wholeTens: "allowed",
};
const models = {
  stack: { shape: "mul.column", items: 2, limits: limitsForColumns },
  math: { shape: "decimal.from-fraction", items: 2, limits: { expressions: ["1/20", "3/8", "7/20", "9/25"] } },
  rewrite: { shape: "frac.rewrite-three", items: 2, limits: { triples: ["1/2, 1/5, 7/20", "1/3, 2/5, 1/6", "3/4, 2/7, 3/5"] } },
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

const alternatingSide = (id: string, order: readonly ("stack" | "math")[]) => ({
  template: WORKING_MIXED, instruction: "Calculate. Show your working.", rowOrder: "authored",
  rows: order.map((kind, i) => ({ ...models[kind], id: id + "-" + i, items: 1 })),
});

describe("mixed working worksheets", () => {
  it("retains the authored question order and places neighboring stacks together", () => {
    const result = planBook({ snapshot, book: {
      bookId: "mixed-worksheet", childId: "test-child",
      sheets: [{ sheetId: "mixed-sheet", attempt: 1, qr: { front: "front", back: "back" } }],
    } });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    for (const page of result.pages) {
      const items = result.items.filter(item => item.side === page.side);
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

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI)))("checks mixed worksheets in print", async () => {
    const report = await checkBank(snapshot, await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 60_000);

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI)))("fits six alternated stacks and equations in print", async () => {
    const [sheet] = snapshot.sheets;
    const mixed = { ...snapshot, sheets: [{
      ...sheet,
      front: alternatingSide("front", ["stack", "math", "stack", "math", "stack", "math"]),
      back: alternatingSide("back", ["math", "stack", "math", "stack", "math", "stack"]),
    }] };
    const book = await buildBook({
      snapshot: mixed,
      book: { bookId: "mixed-alternating", childId: "test-child",
        sheets: [{ sheetId: sheet.id, attempt: 1, qr: { front: "front", back: "back" } }] },
    }, await openRenderer(testAssets()), PART_OF_BOOK);
    if (book.status !== "built") throw new Error(book.problems.join("\n"));
    expect(book.pages).toHaveLength(2);
    for (const { model } of book.pages) {
      const stacks = book.items.filter(item => item.side === model.side && item.face.kind === "column");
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
