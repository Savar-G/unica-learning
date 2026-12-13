import { describe, expect, it } from "vitest";
import type { Ink, PageModel, Rect, Region } from "../contract";
import { checkOperatorAlignment } from "../checks/operator-alignment";
import { checkStackedOperandWidths, fitStackedOperandRails } from "./stacked-operand-rails";

const rect = (x: number, y: number, w: number, h = 14): Rect => ({ x, y, w, h });
const text = (value: string, box: Rect, align: "left" | "center" = "left"): Ink =>
  ({ kind: "text", text: value, rect: box, role: "horizontal-fact", align });
const stack = (top: string, den: string, x: number, y: number, width: number): Ink[] => [
  text(top, rect(x, y, width), "center"),
  { kind: "fill", color: "black", rect: rect(x, y + 15, width, 1) },
  text(den, rect(x, y + 17, width), "center"),
];

function row(item: string, y: number, firstWidth: number, answerX: number): Region[] {
  const at = (role: Region["role"], area: Rect, ink: Ink[] = []): Region =>
    ({ id: `${item}/${role}`, item, role, part: null, rect: area, ink });
  const plus = 80 + firstWidth + 4;
  const equals = plus + 14 + 23.8 + 4;
  return [
    at("slot", rect(40, y, 330, 42)),
    at("question", rect(80, y, 250, 42), [
      ...stack("1", firstWidth > 20 ? "16" : "7", 80, y, firstWidth),
      text("+", rect(plus, y + 8, 10)),
      ...stack("1", "12", plus + 14, y, 23.8),
      text("=", rect(equals, y + 8, 10)),
    ]),
    at("answer", rect(answerX, y, 80, 42)),
    at("reach", rect(answerX - 4, y, 88, 42)),
  ];
}

function page(firstAnswerX: number): PageModel {
  return { id: "page", sheetId: "sheet", attempt: 1, side: "front", page: 1, levelName: "5",
    instruction: "Add.", template: "book-guided-fractions", qr: "sample", topicCode: "5-1", topicTitle: "Fractions",
    size: { w: 612, h: 792 }, captures: [], regions: [...row("one", 100, 13.9, firstAnswerX), ...row("two", 180, 23.8, 164)] };
}

describe("same-form stacked operands", () => {
  it("uses one width, centers the digits and aligns the operators while retaining the crop boxes", () => {
    const before = page(164);
    const { page: after, blocked } = fitStackedOperandRails(before);
    expect(checkStackedOperandWidths(before)).toHaveLength(1);
    expect(checkOperatorAlignment(before)).toHaveLength(2);
    expect(checkStackedOperandWidths(after)).toEqual([]);
    expect(checkOperatorAlignment(after)).toEqual([]);
    expect(blocked).toEqual([]);
    expect(after.regions[1].ink.slice(0, 3).map(mark => mark.rect.w)).toEqual([23.8, 23.8, 23.8]);
    expect(after.regions[1].ink.filter(mark => mark.kind === "text").slice(0, 2).map(mark => mark.align)).toEqual(["center", "center"]);
    expect(after.regions.filter(region => region.role !== "question")).toEqual(before.regions.filter(region => region.role !== "question"));
  });

  it("reports a fixed box that would violate the equals clearance and leaves both rows intact", () => {
    const before = page(161);
    const { page: after, blocked } = fitStackedOperandRails(before);
    expect(after).toEqual(before);
    expect(blocked[0].obstructed[0].areas.join(" ")).toContain("equals gap");
  });
});
