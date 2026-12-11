import { describe, expect, it } from "vitest";
import { placeProblems } from "../checks/level-check";
import { checkPage } from "../checks/page-rules";
import { questionRows } from "../checks/printed-answers";
import { PRINT_RULES, type BookItem, type Region, type Side } from "../contract";
import { fractionAdd } from "../shapes/fraction-add";
import { fractionAddGuided } from "../shapes/fraction-add-guided";
import { buildPages, itemRegions } from "./build-pages";
import { guidedFinalBlank, guidedFractionPlace, guidedFractions } from "./guided-fraction";
import { sidePlaces } from "./templates";
import { WORKSHEET_MATH_GAP, worksheetMathInkRect } from "./worksheet-math-ink";

const id = "guided-mixed-review";
const plain = { operands: [{ whole: 0, top: 1, bottom: 4 }, { whole: 0, top: 1, bottom: 4 }] } as Parameters<typeof fractionAdd.face>[0];
const guided = { operands: [{ whole: 0, top: 1, bottom: 3 }, { whole: 0, top: 5, bottom: 9 }], guide: "one" } as Parameters<typeof fractionAddGuided.face>[0];
const sidePlan = { instruction: "Add the fractions.", template: guidedFractions, rows: [] };
const shapeItem = (side: Side, number: number, isGuided: boolean, guide = guided): BookItem => {
  const shape = isGuided ? fractionAddGuided : fractionAdd;
  const question = isGuided ? guide : plain;
  const face = isGuided ? fractionAddGuided.face(guide) : fractionAdd.face(plain);
  const answer = isGuided ? fractionAddGuided.answer(guide) : fractionAdd.answer(plain);
  const steps = isGuided ? fractionAddGuided.steps(guide) : fractionAdd.steps(plain);
  return { id: `${id}/1/${side}/${number}`, sheetId: id, side, number, rowId: `row-${number}`, question,
    shape: shape.id, shapeVersion: shape.version, face, answer, steps, difficulty: 0 };
};
const finalRegion = (regions: readonly Region[], item: BookItem) =>
  regions.find(({ role, part, item: regionItem }) => role === "answer" && regionItem === item.id && part === guidedFinalBlank(item.face, item.answer))!;
const sheet = { id, topic: { id: "t", code: "5-4", title: "Adding fractions" }, firstPage: 1, front: sidePlan, back: sidePlan };
const build = (items: BookItem[]) => {
  const built = buildPages([{ levelName: "5", attempt: 1, qr: { front: "guided-front", back: "guided-back" }, items, sheet }]);
  if (!built.ok) throw new Error(built.problems.join("\n"));
  return built.pages;
};

describe("the final answer column on a guided fraction page", () => {
  it("aligns ordinary and guided results on each side with the same visible clearance", () => {
    const items = (["front", "back"] as const).flatMap((side) => [shapeItem(side, 1, false), shapeItem(side, 2, true)]);
    for (const page of build(items)) {
      const own = items.filter((item) => item.side === page.side);
      const [ordinary, worked] = own.map((item) => finalRegion(page.regions, item));
      const { places } = sidePlaces(guidedFractions, page.side, own.length);
      const raw = own.map((item, i) => itemRegions(places[i], item, (name) => name));
      expect(finalRegion(raw[0], own[0]).rect.x).not.toBe(finalRegion(raw[1], own[1]).rect.x);
      const widest = Math.max(...raw.map((one, i) => finalRegion(one, own[i]).rect.x));
      expect(ordinary.rect.x).toBeCloseTo(widest, 5);
      expect(worked.rect.x).toBeCloseTo(widest, 5);
      const numerator = (regions: readonly Region[]) => regions.find((region) => region.role === "answer" && region.item === own[1].id && region.part === "blank-1")!;
      const naturalNumerator = numerator(raw[1]).rect;
      expect(numerator(page.regions).rect).toEqual({ ...naturalNumerator, x: expect.closeTo(naturalNumerator.x, 5) });
      for (const item of own) {
        const answer = finalRegion(page.regions, item);
        const question = page.regions.find(region => region.role === "question" && region.item === item.id)!;
        const equals = question.ink.at(-1)!;
        expect(equals).toMatchObject({ kind: "text", text: "=", align: "left" });
        const glyph = worksheetMathInkRect(equals);
        expect(answer.rect.x - PRINT_RULES.answer.outline / 2 - glyph.x - glyph.w).toBeCloseTo(WORKSHEET_MATH_GAP, 5);
        const reach = page.regions.find(region => region.role === "reach" && region.item === item.id && region.part === answer.part)!;
        expect(answer.rect.x - reach.rect.x).toBeCloseTo(WORKSHEET_MATH_GAP, 5);
      }
      expect(checkPage(page, own)).toEqual([]);
      expect(placeProblems(page, guidedFractions, own)).toEqual([]);
      const shifted = { ...page, regions: page.regions.map(region =>
        region === ordinary || region === worked ? { ...region, rect: { ...region.rect, x: region.rect.x + 2 } } : region) };
      expect(checkPage(shifted, own)).toContainEqual(expect.stringContaining("the final answer boxes must start in one column at the widest row"));

      const place = places[1];
      const item = own[1];
      expect(item.face.kind === "equation" && guidedFractionPlace(place, item.face, item.answer, place.slot.x + place.slot.w)).toBeNull();
    }
  });

  it("folds an otherwise inline row when a wider result needs room on the same column", () => {
    const wider = { ...guided, operands: [{ whole: 0, top: 15, bottom: 16 }, { whole: 0, top: 3, bottom: 4 }] } as typeof guided;
    const inline = { ...guided, operands: [{ whole: 0, top: 7, bottom: 18 }, { whole: 0, top: 5, bottom: 6 }] } as typeof guided;
    const items = (["front", "back"] as const).flatMap(side => [shapeItem(side, 1, true, inline), shapeItem(side, 2, true, wider)]);
    const page = build(items)[0];
    const [first, second] = items;
    const places = guidedFractions.sides.front.places;
    const raw = itemRegions(places[0], first, name => name);
    const rows = questionRows(page.regions.filter(region => region.item === first.id), first.face);
    expect(questionRows(raw, first.face)).toEqual(["7/18+5/6=7/18+□/18=□"]);
    expect(rows).toEqual(["7/18+5/6=", "7/18+□/18=□"]);
    const widestBox = finalRegion(page.regions, second);
    expect(finalRegion(page.regions, first).rect.x).toBeCloseTo(widestBox.rect.x, 5);
    expect(widestBox.rect.x + widestBox.rect.w + PRINT_RULES.reach.right).toBeCloseTo(places[1].slot.x + places[1].slot.w, 5);
    expect(checkPage(page, items)).toEqual([]);
  });
});
