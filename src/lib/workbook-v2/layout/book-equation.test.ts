import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import { LEVEL_5_PAGE_LAYOUT } from "../build/book-input";
import { checkCompactEquationPrint } from "../checks/compact-equation-print";
import { pageCoverageProblems } from "../checks/page-coverage";
import { checkPage } from "../checks/page-rules";
import { referenceFactGutterProblem } from "../checks/reference-fact-gutter";
import { CONTENT_WIDTH, contentLeft, PRINT_RULES, WORKING_MATH, type Answer, type EquationFace, type FaceToken, type Region } from "../contract";
import { openRenderer } from "../render/typst";
import { lcmPair } from "../shapes/lcm-pair";
import { lcmThree } from "../shapes/lcm-three";
import { skipTypstTests, testAssets } from "../testing/typst";
import { PRINTED_ROLES } from "../type-roles";
import { bookEquationOf, bookEquationRails, bookLinePlace } from "./book-equation";
import { withReferenceFactGutter } from "./reference-fact-gutter";
import { sourceLibrary } from "./source-layout";
import { fitProblem } from "./template-fit";
import { LAYOUTS, TEMPLATES } from "./templates";
import { equalsBoxGap, WORKSHEET_EQUALS_BOX_GAP } from "./worksheet-math-ink";

const SOURCE_TEMPLATES = sourceLibrary(TEMPLATES);

const item = (text: string, number: number) => {
  const face: EquationFace = { kind: "equation", tokens: [{ text }, { text: "=" }, { blank: "answer" }] };
  const answer: Answer = { parts: [{ name: "answer", kind: "whole-number", value: "24" }] };
  return { face, answer, number };
};

function compactFactPlan() {
  const side = (id: string, min: number, max: number) => ({
    template: "book-facts-2x8",
    instruction: "Multiply.",
    rows: [{ id, shape: "fact.mul", items: 2, limits: { tables: [5], second: { min, max }, result: { min: 0, max: 100 }, order: "up" } }],
  });
  const plan = planBook({
    snapshot: {
      format: 1, id: "compact-facts", level: { id: "level-5", name: "5" },
      topics: [{ id: "fact-topic", code: "5-1", title: "Multiplication facts", sheets: ["fact-sheet"] }],
      sheets: [{ id: "fact-sheet", firstPage: 1, front: side("front-facts", 9, 10), back: side("back-facts", 7, 8) }],
    },
    book: { bookId: "fact-book", childId: "test-child", sheets: [{ sheetId: "fact-sheet", attempt: 1, qr: { front: "fact-front", back: "fact-back" } }] },
  }, undefined, undefined, { legacyContent: true });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return { page: plan.pages[0], items: plan.items.filter(item => item.side === "front") };
}

describe("compact worksheet equations", () => {
  it.each([["book-facts-2x8", 16], ["book-lcm-1x8", 8]] as const)("registers %s for explicit use only", (id, count) => {
    const template = TEMPLATES.get(id);
    expect(template?.sides.front.places).toHaveLength(count);
    expect(template?.sides.back.places).toHaveLength(count);
    expect(LAYOUTS.has(id)).toBe(false);
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("keeps tracked operands and reserves the optical gap after equals", async () => {
    const { page, items } = compactFactPlan();
    const renderer = await openRenderer(testAssets());
    const { texts } = await renderer.report([page]);
    for (const item of items) {
      const regions = page.regions.filter(region => region.item === item.id);
      const label = regions.find(region => region.role === "label")!;
      const question = regions.find(region => region.role === "question")!;
      const answer = regions.find(region => region.role === "answer")!;
      const drawn = [label.ink[0], ...question.ink].map(mark => texts.find(text =>
        mark.kind === "text" && text.text === mark.text && Math.abs(text.start.x - mark.rect.x) <= 0.01,
      )!);
      expect(drawn[1].start.x - drawn[0].end.x).toBeGreaterThanOrEqual(4);
      for (let i = 2; i < drawn.length; i++) {
        expect(drawn[i].start.x - drawn[i - 1].end.x, `after ${drawn[i - 1].text}`).toBeCloseTo(4, 2);
        expect(drawn[i].start.y).toBeCloseTo(drawn[1].start.y, 2);
      }
      expect(answer.rect.x - drawn[drawn.length - 1].end.x).toBeCloseTo(3.18, 2);
    }
  });

  it("refuses a digit moved off the compact equation baseline within the question rectangle", () => {
    const { page, items } = compactFactPlan();
    expect(checkPage(page, items)).toEqual([]);
    const question = page.regions.find(region => region.role === "question" && region.item === items[1].id)!;
    const digit = question.ink.find(mark => mark.kind === "text" && mark.text === "10")!;
    expect(digit).toBeDefined();
    const shifted = { ...question, ink: question.ink.map(mark => mark === digit ? { ...mark, rect: { ...mark.rect, y: mark.rect.y - 1 } } : mark) };
    const moved = { ...page, regions: page.regions.map(region => region === question ? shifted : region) };
    expect(checkPage(moved, items)).toEqual(["Page 1: question 2 must keep its compact equation on one baseline."]);
  });

  it("allows an equals sign's side bearing to enter the reach and rejects ink entering it", () => {
    const { page, items } = compactFactPlan();
    expect(checkPage(page, items)).toEqual([]);
    const question = page.regions.find(region => region.role === "question" && region.item === items[0].id)!;
    const moved = { ...page, regions: page.regions.map(region => {
      if (region !== question) return region;
      const ink = region.ink.map(mark => mark.kind === "text" && mark.text === "=" ?
        { ...mark, rect: { ...mark.rect, x: mark.rect.x + 1 } } : mark);
      return { ...region, rect: { ...region.rect, w: region.rect.w + 1 }, ink };
    }) };
    expect(checkPage(moved, items)).toContain('Page 1: "question-1" enters the reach "reach-1".');
  });

  type Row = { id: string; shape: "lcm.pair" | "lcm.three"; items: number; limits: Record<string, unknown> };
  const lcmPlan = (front: Row[], back: Row[], contentRules?: "source-content-v1") => {
    const side = { template: "book-lcm-1x8", instruction: "Find the least common multiple." };
    return planBook({
      snapshot: {
        format: 1, id: "compact-lcm", level: { id: "level-5", name: "5", ...(contentRules && { contentRules }) },
        topics: [{ id: "lcm-topic", code: "5-1", title: "Least common multiples", sheets: ["lcm-sheet"] }],
        sheets: [{ id: "lcm-sheet", firstPage: 1, front: { ...side, rows: front }, back: { ...side, rows: back } }],
      },
      book: { bookId: "lcm-test", childId: "test-child", ...(contentRules && { pageLayout: LEVEL_5_PAGE_LAYOUT }), sheets: [{ sheetId: "lcm-sheet", attempt: 1, qr: { front: "lcm-front", back: "lcm-back" } }] },
    }, undefined, undefined, contentRules ? undefined : { legacyContent: true });
  };
  const FIXED_FRONT: Row[] = [
    { id: "pair", shape: "lcm.pair", items: 1, limits: { numbers: { min: 10, max: 12 }, form: "shared-factor" } },
    { id: "triple", shape: "lcm.three", items: 1, limits: { numbers: { min: 10, max: 12 }, multiple: { min: 660, max: 660 }, form: "coprime-third" } },
  ];
  const SHORT_BACK: Row[] = [{ id: "short-pair", shape: "lcm.pair", items: 1, limits: { numbers: { min: 4, max: 6 }, form: "shared-factor" } }];

  it("admits full two- and three-number LCM prompts on a one-column sheet", () => {
    const plan = lcmPlan(FIXED_FRONT, SHORT_BACK);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.pages[0].regions.filter(region => region.role === "work")).toHaveLength(0);
    expect(plan.items.filter(question => question.side === "front")).toMatchObject([
      { face: { tokens: [{ text: "LCM(10,12)" }, { text: "=" }, { blank: "answer" }] }, answer: { parts: [{ name: "answer", value: "60" }] } },
      { face: { tokens: [{ text: "LCM(10,11,12)" }, { text: "=" }, { blank: "answer" }] }, answer: { parts: [{ name: "answer", value: "660" }] } },
    ]);
  });

  it("asks the same fixed prompts under the source content rules, with no Solution because the sheet stores none", () => {
    const plans = [lcmPlan(FIXED_FRONT, SHORT_BACK), lcmPlan(FIXED_FRONT, SHORT_BACK, "source-content-v1")].map(plan => {
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      return plan;
    });
    expect(plans[1].items.map(({ face }) => face)).toEqual(plans[0].items.map(({ face }) => face));
    expect(plans[1].pages.flatMap(({ regions }) => regions).some(({ role }) => role === "example")).toBe(false);
  });

  it("keeps working room beside each LCM answer of a book on the source content rules", () => {
    const plan = lcmPlan(
      [{ id: "pair", shape: "lcm.pair", items: 2, limits: { numbers: { min: 4, max: 12 }, form: "shared-factor" } }],
      [{ id: "back-pair", shape: "lcm.pair", items: 2, limits: { numbers: { min: 4, max: 20 }, form: "shared-factor" } }],
      "source-content-v1",
    );
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.pages).toHaveLength(2);
    for (const page of plan.pages) {
      const working = page.regions.filter(region => region.role === "work");
      expect(working).toHaveLength(2);
      for (const region of working) {
        const reach = page.regions.find(other => other.role === "reach" && other.item === region.item)!;
        expect(region.rect.x).toBeGreaterThan(reach.rect.x + reach.rect.w);
        expect(region.rect.h).toBe(40);
      }
      expect(pageCoverageProblems(page)).not.toContain("the questions leave a large unused side margin");
      expect(pageCoverageProblems({ ...page, regions: page.regions.filter(region => region.role !== "work") }))
        .toContain("the questions leave a large unused side margin");
    }
  });

  it("retains the two-column prompt limit and the one-column answer limit", () => {
    const pair = { a: 10, b: 12 };
    expect(fitProblem(TEMPLATES.get("book-facts-2x8")!, lcmPair.face(pair), lcmPair.answer(pair))).toContain("has 9");
    const oversized = { a: 34, b: 35, c: 36 };
    expect(fitProblem(TEMPLATES.get("book-lcm-1x8")!, lcmThree.face(oversized), lcmThree.answer(oversized))).toContain("characters in an answer");
  });

  it.each<{ name: string; tokens: FaceToken[] }>([
    { name: "a blank inside the equation", tokens: [{ text: "3×" }, { blank: "answer" }, { text: "=24" }] },
    { name: "a blank named for a different part", tokens: [{ text: "3×8=" }, { blank: "other" }] },
    { name: "two blanks", tokens: [{ blank: "other" }, { text: "×8=" }, { blank: "answer" }] },
  ])("refuses $name in both the rails and the drawn row", ({ tokens }) => {
    const place = TEMPLATES.get("book-facts-2x8")!.sides.front.places.find(bookLinePlace)!;
    const { answer, number } = item("3×8", 1);
    const question = { face: { kind: "equation", tokens } as const, answer, number };
    expect(bookEquationRails([place], [question]).size).toBe(0);
    expect(bookEquationOf(place, question, place.slot.x + 120)).toBeNull();
  });

  it.each(["front", "back"] as const)("uses row-major places and a separate mono answer column on the %s", side => {
    const places = TEMPLATES.get("book-facts-2x8")!.sides[side].places.slice(0, 4).filter(bookLinePlace);
    expect(places).toHaveLength(4);
    expect(places[0].slot.y).toBe(places[1].slot.y);
    expect(places[0].slot.x).toBe(places[2].slot.x);
    const items = [item("3×8", 1), item("6×4", 2), item("1200÷50", 3), item("12×2", 4)];
    const rails = bookEquationRails(places, items);
    const drawn = places.map((place, i) => bookEquationOf(place, items[i], rails.get(place.slot.x)!)!);
    expect(drawn[0].area.answer.x).toBe(drawn[2].area.answer.x);
    expect(drawn[1].area.answer.x).toBe(drawn[3].area.answer.x);
    for (const [i, row] of drawn.entries()) {
      expect([row.label, ...row.ink].every(mark => mark.kind === "text" && mark.role === PRINTED_ROLES.tokens)).toBe(true);
      expect(row.question.x - row.label.rect.x - row.label.rect.w).toBeGreaterThanOrEqual(4);
      const end = row.ink.at(-1)!.rect;
      expect(row.area.answer.x - end.x - end.w).toBeCloseTo(WORKSHEET_EQUALS_BOX_GAP);
      expect(row.area.reach.x + row.area.reach.w).toBeLessThanOrEqual(places[i].slot.x + places[i].slot.w);
    }
    expect(drawn[0].question.x).toBeGreaterThan(drawn[2].question.x);
    expect(drawn[1].question.x).toBeGreaterThan(drawn[3].question.x);
  });

  it("keeps the label and equals clearance on both widths of anchored working row", () => {
    const template = SOURCE_TEMPLATES.get(WORKING_MATH)!;
    const places = template.sides.front.places.slice(0, 2).filter(bookLinePlace)
      .map(place => ({ ...place, leftAnchored: true as const }));
    const items = [item("3×8", 1), item("1200÷50", 2)];
    const rail = bookEquationRails(places, items).get(places[0].slot.x)!;
    for (const [i, place] of places.entries()) {
      const row = bookEquationOf(place, items[i], rail)!;
      expect(row.ink[0].rect.x - row.label.rect.x - row.label.rect.w).toBeCloseTo(4.33);
      const equals = row.ink.at(-1)!.rect;
      expect(row.area.answer.x - equals.x - equals.w).toBeCloseTo(equalsBoxGap(true));
      const { sourceLayout: _, ...issued } = place;
      const before = bookEquationOf(issued, items[i], bookEquationRails([issued], [items[i]]).get(place.slot.x)!)!;
      const sign = before.ink.at(-1)!.rect;
      expect(before.area.answer.x - sign.x - sign.w).toBeCloseTo(WORKSHEET_EQUALS_BOX_GAP);
    }
  });

  it("fails a seeded wide equals-to-box gap on an anchored working row", () => {
    const place = { ...SOURCE_TEMPLATES.get(WORKING_MATH)!.sides.front.places.filter(bookLinePlace)[0], leftAnchored: true as const };
    const exercise = item("3×8", 1);
    const row = bookEquationOf(place, exercise, bookEquationRails([place], [exercise]).get(place.slot.x)!)!;
    const label: Region = { id: "label-1", role: "label", item: "one", part: null, rect: row.label.rect, ink: [row.label] };
    const question: Region = { id: "question-1", role: "question", item: "one", part: null, rect: row.question, ink: row.ink };
    const results: string[] = [];
    const check = (x: number) => checkCompactEquationPrint(WORKING_MATH, 1, label, question,
      { ...row.area.answer, x }, problem => results.push(problem), true, true);
    check(row.area.answer.x);
    expect(results).toEqual([]);
    check(row.area.answer.x + 146.03);
    expect(results).toEqual(["question 1 must clear its answer column"]);
  });

  it.each(["front", "back"] as const)("keeps 8.5 points between facts when the %s needs a wider gutter", side => {
    const template = SOURCE_TEMPLATES.get("book-facts-2x8")!;
    const rows = [item("123÷12+1", 1), item("6×4", 2)];
    const fitted = withReferenceFactGutter(template, side, rows);
    const places = fitted.sides[side].places.filter(bookLinePlace).map(place => ({ ...place, leftAnchored: true as const }));
    const rails = bookEquationRails(places, rows);
    const outerBox = bookEquationOf(places[0], rows[0], rails.get(places[0].slot.x)!)!.area.answer;
    const gutter = places[1].slot.x - outerBox.x - outerBox.w - PRINT_RULES.answer.outline / 2;
    expect(fitted).not.toBe(template);
    expect(gutter).toBeCloseTo(8.5, 2);
  });

  it.each(["front", "back"] as const)("finds room for the widest check question in both columns of the %s", side => {
    const template = SOURCE_TEMPLATES.get("book-facts-2x8")!;
    const rows = Array.from({ length: 16 }, (_, i) => item("273×3+2", i + 1));
    const fitted = withReferenceFactGutter(template, side, rows);
    const places = fitted.sides[side].places.filter(bookLinePlace).map(place => ({ ...place, leftAnchored: true as const }));
    const rails = bookEquationRails(places, rows);
    const boxes = places.map((place, i) => bookEquationOf(place, rows[i], rails.get(place.slot.x)!)!.area.answer);
    expect(places[1].slot.x - places[0].slot.x - places[0].slot.w).toBeGreaterThanOrEqual(0);
    if (side === "back") expect(boxes[1].x + boxes[1].w).toBeLessThanOrEqual(contentLeft("back") + CONTENT_WIDTH);
  });

  it.each(["front", "back"] as const)("widens the %s right fact column when its gutter already fits", side => {
    const template = SOURCE_TEMPLATES.get("book-facts-2x8")!;
    const rows = Array.from({ length: 16 }, (_, i) => item(`${85 + i}×2+1`, i + 1));
    const fitted = withReferenceFactGutter(template, side, rows);
    const places = fitted.sides[side].places.filter(bookLinePlace).map(place => ({ ...place, leftAnchored: true as const }));
    const rails = bookEquationRails(places, rows);
    expect(places[1].slot.w).toBeGreaterThan(template.sides[side].places[1].slot.w);
    expect(places[0].slot.w).toBe(template.sides[side].places[0].slot.w);
    expect(places.every((place, i) => bookEquationOf(place, rows[i], rails.get(place.slot.x)!) !== null)).toBe(true);
  });

  it("rejects a seeded cramped gutter between otherwise aligned fact rows", () => {
    const { page } = compactFactPlan();
    page.leftAnchored = true;
    const rightLabel = page.regions.filter(region => region.role === "label")[1];
    const leftAnswer = page.regions.find(region => region.role === "answer")!;
    leftAnswer.rect.x = rightLabel.rect.x - leftAnswer.rect.w - PRINT_RULES.answer.outline / 2 - 8.5;
    expect(referenceFactGutterProblem(page)).toBeUndefined();
    leftAnswer.rect.x += 4;
    expect(referenceFactGutterProblem(page)).toContain("8.5 points");
  });
});
