import { describe, expect, it } from "vitest";
import type { Ink, PageModel, Rect, Region } from "../contract";
import { checkOperatorAlignment } from "../checks/operator-alignment";
import { checkInlineOperandLabelGaps, checkStackedOperandWidths, fitStackedOperandRails } from "./stacked-operand-rails";

const rect = (x: number, y: number, w: number, h = 14): Rect => ({ x, y, w, h });
const text = (value: string, box: Rect, align: "left" | "center" = "left"): Extract<Ink, { kind: "text" }> =>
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

function inlineRow(item: string, label: string, left: string, right: string, y: number, boxX: number): Region[] {
  const at = (role: Region["role"], area: Rect, ink: Ink[] = []): Region =>
    ({ id: `${item}/${role}`, item, role, part: null, rect: area, ink });
  let x = 80;
  const equation = [left, "×", right, "="].map(token => {
    const width = 9.9 * token.length;
    const mark = text(token, rect(x, y, width));
    x += width + 4;
    return mark;
  });
  return [
    at("slot", rect(40, y, 180, 42)),
    at("label", rect(46, y, 30), [{ ...text(label, rect(46, y, 30)), role: "number-label" }]),
    at("question", rect(80, y, x - 80), equation),
    at("answer", rect(boxX, y, 80, 42)),
    at("reach", rect(boxX - 4, y, 84, 42)),
  ];
}

describe("same-form inline operands", () => {
  const inlinePage = (boxX: number): PageModel => ({
    ...page(164), template: "facts-2x8",
    regions: [...inlineRow("nine", "(9)", "3", "2", 100, boxX), ...inlineRow("ten", "(10)", "10", "3", 180, 155)],
  });
  const axes = (model: PageModel) => model.regions.filter(region => region.role === "question").map(region => region.ink);

  it("anchors the shared cell after the widest label and right-aligns digits", () => {
    const before = inlinePage(155);
    const { page: after, blocked } = fitStackedOperandRails(before);
    const aligned = axes(after);
    expect(aligned[0][0].rect.x).toBeCloseTo(46 + 28.8 + 0.012 + 6.33);
    expect(aligned[0][0].rect).toEqual({ ...aligned[1][0].rect, y: 100 });
    expect(aligned[0][0]).toMatchObject({ align: "right", text: "3" });
    expect(aligned[1][0]).toMatchObject({ align: "right", text: "10" });
    expect(checkOperatorAlignment(after)).toEqual([]);
    expect(checkStackedOperandWidths(after)).toEqual([]);
    expect(blocked).toEqual([]);
    expect(after.regions.filter(region => region.role !== "question")).toEqual(before.regions.filter(region => region.role !== "question"));
    expect(fitStackedOperandRails(after).page).toEqual(after);
  });

  it("leaves the full cohort unchanged when the frozen box is too close", () => {
    const before = inlinePage(135);
    const result = fitStackedOperandRails(before);
    expect(result.page).toEqual(before);
    expect(result.blocked[0].obstructed[0].areas.join(" ")).toContain("equals gap");
  });

  it("separates a tight label even when the operators already align", () => {
    const before: PageModel = {
      ...inlinePage(155),
      regions: [...inlineRow("nine", "(9)", "4", "2", 100, 155), ...inlineRow("ten", "(10)", "6", "3", 180, 155)],
    };
    assertInlineTight(before);
    const { page: after, blocked } = fitStackedOperandRails(before);
    expect(blocked).toEqual([]);
    expect(checkInlineOperandLabelGaps(after)).toEqual([]);
    expect(checkOperatorAlignment(after)).toEqual([]);
    expect(axes(after)[0][0].rect.x).toBeGreaterThan(axes(before)[0][0].rect.x);
    expect(after.regions.filter(region => region.role !== "question")).toEqual(before.regions.filter(region => region.role !== "question"));
  });

  function assertInlineTight(page: PageModel) {
    // Both four-token equations are already aligned, but the widest label ends only 5.2 pt before x=80.
    // Move both expressions left two points so the seeded failure is a visible 3.19 pt gap.
    for (const row of axes(page)) for (const mark of row) mark.rect.x -= 2;
    expect(checkOperatorAlignment(page)).toEqual([]);
    expect(checkInlineOperandLabelGaps(page)).toEqual([
      expect.objectContaining({ item: "nine", gap: expect.closeTo(3.188) }),
      expect.objectContaining({ item: "ten", gap: expect.closeTo(3.188) }),
    ]);
  }
});
