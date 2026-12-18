import { describe, expect, it } from "vitest";
import type { SnapshotSheet } from "../bank/snapshot";
import { faceTokenText, MIXED_REWRITE_TEMPLATE, type BookItem, type Face, type Side } from "../contract";
import { expressionFace } from "../shapes/fraction";
import { easyToHard } from "./question-order";
import { setOrder } from "./set-question-check";

interface Row { id: string; shape?: string; asks: readonly (string | Face)[] }
const textOf = (face: Face): string => face.kind === "bracket" ? `${face.inside} ÷ ${face.outside}`
  : face.kind === "equation" ? face.tokens.map(token => "blank" in token ? "□" : faceTokenText(token)).join("").replace(/=□$/, "") : "story";

function order(rows: readonly Row[], { side = "back", code = "5-5", firstPage = 81, template = "fractions-1x8" }: { side?: Side; code?: string; firstPage?: number; template?: string } = {}): string[] {
  const page = { template: { id: template }, rows: rows.map(({ id, asks, shape = "frac.add" }) => ({ id, items: asks.length, limits: {}, shape: { id: shape } })) };
  const sheet = { id: "sheet", firstPage, topic: { code }, front: page, back: page } as unknown as SnapshotSheet;
  const items = rows.flatMap(({ id, asks, shape = "frac.add" }) => asks.map(ask =>
    ({ side, rowId: id, shape, difficulty: 0, question: {}, face: typeof ask === "string" ? expressionFace(ask) : ask }) as unknown as BookItem));
  return easyToHard(sheet, side, items).map(({ face }) => textOf(face).replace(/⁄/g, "/"));
}
const rewrite = (...terms: [string, number][]): Face => ({ kind: "equation", tokens: terms.flatMap(([source, target], i) =>
  [{ text: source }, { text: "=" }, { blank: `n${i}` }, { text: "/" }, { text: String(target) }]) });

describe("easy to hard on a page of set questions", () => {
  it("keeps the review questions first and sorts the review and the new part apart", () => {
    expect(order([{ id: "back-review-frac-add", asks: ["5/6 + 9/10", "1/5 + 1/2"] }, { id: "back-practice-frac-add", asks: ["5/6 + 3/10", "1/7 + 2/7"] }]))
      .toEqual(["1/5 + 1/2", "5/6 + 9/10", "1/7 + 2/7", "5/6 + 3/10"]);
  });

  it("takes the first row of a back as the review when no row says so, and none on a front", () => {
    const rows = [{ id: "draft-1", asks: ["5/6 + 9/10"] }, { id: "draft-2", asks: ["1/5 + 1/2"] }];
    expect(order(rows)).toEqual(["5/6 + 9/10", "1/5 + 1/2"]);
    expect(order(rows, { side: "front" })).toEqual(["1/5 + 1/2", "5/6 + 9/10"]);
  });

  it("sorts sums by their extra steps, then mixed numbers, then the common bottom number", () => {
    expect(order([{ id: "new", asks: ["5/6 + 7/10", "2/3 + 3/4", "1/10 + 1/15", "2 1/5 + 1/3", "1/7 + 2/9", "1/3 + 1/4"] }], { side: "front" }))
      .toEqual(["1/3 + 1/4", "1/7 + 2/9", "2 1/5 + 1/3", "1/10 + 1/15", "2/3 + 3/4", "5/6 + 7/10"]);
  });

  it("puts a borrow after the differences without one", () => {
    expect(order([{ id: "new", shape: "frac.sub", asks: ["3 1/5 − 1 2/5", "4 7/9 − 1 2/9", "5 2/7 − 1/7"] }], { side: "front" }))
      .toEqual(["5 2/7 − 1/7", "4 7/9 − 1 2/9", "3 1/5 − 1 2/5"]);
  });

  it("puts the largest bottom numbers last where the ladder page asks for that", () => {
    const rows = [{ id: "new", asks: ["1/13 + 1/5", "2/3 + 3/4"] }];
    expect(order(rows, { side: "front", code: "5-6", firstPage: 117 })).toEqual(["2/3 + 3/4", "1/13 + 1/5"]);
    expect(order(rows, { side: "front", code: "5-6", firstPage: 115 })).toEqual(["1/13 + 1/5", "2/3 + 3/4"]);
  });

  it("sorts each operation on its own and keeps the operations in their place", () => {
    expect(order([{ id: "a", shape: "frac.mul", asks: ["2 1/2 × 1 1/3", "1/2 × 1/3"] }, { id: "b", shape: "frac.div", asks: ["3/4 ÷ 1/2", "1/5 ÷ 2/3"] }], { side: "front" }))
      .toEqual(["1/2 × 1/3", "2 1/2 × 1 1/3", "1/5 ÷ 2/3", "3/4 ÷ 1/2"]);
  });

  it("sorts least common multiples by the answer, and whole-number sums by digits and carries", () => {
    expect(order([{ id: "new", shape: "lcm.pair", asks: ["LCM(5,7)", "LCM(2,20)", "LCM(4,6)"] }], { side: "front" })).toEqual(["LCM(4,6)", "LCM(2,20)", "LCM(5,7)"]);
    expect(order([{ id: "new", shape: "mul.line", asks: ["915 × 8", "131 × 2", "27 × 4", "41 × 2"] }], { side: "front" })).toEqual(["41 × 2", "27 × 4", "131 × 2", "915 × 8"]);
  });

  it("moves an LCM question together with the rewrite that uses its answer", () => {
    expect(order([{ id: "lcm", shape: "lcm.pair", asks: ["LCM(8,12)", "LCM(3,7)"] },
      { id: "rewrite", shape: "frac.rewrite", asks: [rewrite(["5/8", 24], ["5/12", 24]), rewrite(["2/7", 21], ["1/3", 21]), rewrite(["7/10", 40], ["3/8", 40]), rewrite(["1/6", 30], ["4/15", 30])] }],
    { template: MIXED_REWRITE_TEMPLATE })).toEqual(["LCM(3,7)", "LCM(8,12)", "2/7=□/211/3=□/21", "5/8=□/245/12=□/24", "1/6=□/304/15=□/30", "7/10=□/403/8=□/40"]);
  });

  it("keeps a two-step whole-number story in its authored position even with fraction stories", () => {
    const row = { id: "story", shape: { id: "story" }, limits: {}, items: 4 };
    const page = { template: { id: "fraction-stories-1x3" }, rows: [row] };
    const sheet = { id: "stories", topic: { code: "5-20" }, front: page, back: page } as unknown as SnapshotSheet;
    const items = [
      { op: "+", left: { op: "×", left: { number: 2 }, right: { number: 3 } }, right: { number: 4 } },
      { rational: { formula: "(a × b) - c", operands: ["2 1/6", "3/4", "5/12"], answer: "fraction" } },
      { op: "+", left: { number: 2 }, right: { number: 3 } },
      { rational: { formula: "a × b", operands: ["1/2", "1/3"], answer: "fraction" } },
    ].map((solver, i) => ({ rowId: "story", side: "front", number: i + 1, shape: "story",
      face: { kind: "story" }, question: { solver } }) as unknown as BookItem);
    expect(easyToHard(sheet, "front", [items[0], items[2]])).toEqual([items[0], items[2]]);
    expect(easyToHard(sheet, "front", items)).toEqual([items[0], items[3], items[2], items[1]]);
    const typed = { ...items[0], question: { solver: {
      op: "+", left: { op: "×", left: { fraction: [1, 2] }, right: { number: 4 } }, right: { number: 3 },
    } } };
    expect(easyToHard(sheet, "front", [typed, items[3]])).toEqual([items[3], typed]);
  });

  it.each([
    ["5-19", "l5-t19-s10", 379, ["a - b", ["11/16", "3/8"]], ["a ÷ b", ["4 1/5", "7/10"]], ["(a × b) - c", ["2 1/6", "3/4", "5/12"]]],
    ["5-20", "l5-t20-s10", 399, ["a ÷ b", ["3/5", "1/10"]], ["a × b", ["3 1/6", "2/3"]], ["(a - b) × c", ["2 5/6", "3/8", "2/3"]]],
  ] as const)("keeps the %s sheet 10 review first and two-step story last", (code, id, firstPage, review, practice, twoStep) => {
    const ids = ["back-review-story-1", "back-practice-story-2", "back-practice-story-3"];
    const page = { template: { id: "fraction-stories-1x3" }, rows: ids.map(id => ({ id, shape: { id: "story" }, limits: {}, items: 1 })) };
    const sheet = { id, firstPage, topic: { code }, front: page, back: page } as unknown as SnapshotSheet;
    const items = [review, practice, twoStep].map(([formula, operands], i) => ({
      side: "back", rowId: ids[i], number: i + 1, shape: "story", face: { kind: "story" },
      question: { solver: { rational: { formula, operands, answer: "fraction" } } },
    }) as unknown as BookItem);
    expect(setOrder(sheet, items, true)).toEqual(items);
    expect(setOrder(sheet, [items[2], items[0], items[1]], true)).toEqual(items);
  });
});
