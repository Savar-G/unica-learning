import { describe, expect, it } from "vitest";
import { LEVEL_5_PAGE_LAYOUT } from "../build/book-input";
import { planBook } from "../build/build-book";

function draw(pair: [number, number], topic = "5-5") {
  const side = (id: string) => ({
    template: "fractions-1x6", instruction: "Add.", rows: [{
      id, shape: "frac.add", items: 2, limits: {
        bottom: { min: 2, max: 20 }, whole: { min: 1, max: 10 }, common: { min: 2, max: 380 },
        left: "fraction", right: "fraction", relation: "unlike", regroup: "below", reduction: "any", pairs: [pair],
      },
    }],
  });
  return planBook({
    snapshot: {
      format: 1, id: "denominator-audit", level: { id: "level-5", name: "5" },
      topics: [{ id: "sum-topic", code: topic, title: "Adding fractions", sheets: ["sum-sheet"] }],
      sheets: [{ id: "sum-sheet", firstPage: topic === "5-5" ? 93 : 121, front: side("front-sums"), back: side("back-sums") }],
    },
    book: {
      bookId: "proof-book", childId: "proof-child", pageLayout: LEVEL_5_PAGE_LAYOUT,
      sheets: [{ sheetId: "sum-sheet", attempt: 1, qr: { front: "sum-front", back: "sum-back" } }],
    },
  });
}

describe("the 5-5 build uses the source denominator range", () => {
  it("accepts a shared factor and an LCM of 42", () => {
    expect(draw([6, 14])).toMatchObject({ ok: true });
  });

  it.each([
    [[5, 7], "uses coprime denominators"],
    [[4, 16], "uses a denominator above 15"],
    [[10, 12], "uses an LCM above 42"],
  ] as const)("refuses the seeded pair %j", (pair, message) => {
    const result = draw([...pair]);
    if (result.ok) throw new Error("The build unexpectedly passed.");
    expect(result.problems[0]).toContain(message);
  });

  it("allows a coprime pair on 5-7", () => {
    expect(draw([5, 7], "5-7")).toMatchObject({ ok: true });
  });
});
