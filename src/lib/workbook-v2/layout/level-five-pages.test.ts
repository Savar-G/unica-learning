import { describe, expect, it } from "vitest";
import { LEVEL_5_PAGE_LAYOUT } from "../build/book-input";
import { planBook } from "../build/build-book";
import { checkPage } from "../checks/page-rules";
import { bottom, right } from "../checks/rects";
import { checkLayout } from "../checks/layout-check";
import { divisionExamplePrintProblem } from "../checks/division-example-print";
import { readPdf } from "../checks/pdf-file";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { fitDrawnWorkbookPages } from "./row-fit";
import { levelFivePageMeasurements } from "../checks/level-five-pages";
import inventedRequest from "../fixtures/book-invented-topic.json";
import { COMPACT_STORY_FLOW, COMPACT_STORY_WORK } from "./story-place";
import { exampleSheetBook, inventedSnapshotFile } from "../testing/sample";
import { exampleInk, separatedFieldEquations } from "./example";
import { fractionAdd } from "../shapes/fraction-add";
import { bookGuidedColumn, bookGuidedPlace } from "./book-guided-fraction";
import { sourceTemplate } from "./source-layout";
import { sidePlaces, TEMPLATES } from "./templates";
import { WORKSHEET_EQUALS_BOX_GAP } from "./worksheet-math-ink";

function continuation(template: string, shape: string, frontLimits: unknown, options: {
  items?: number;
  backLimits?: unknown;
  backTemplate?: string;
  authoredExample?: { equation: string; explanation: string };
} = {}) {
  const { items = 8, backLimits = frontLimits, backTemplate = template, authoredExample } = options;
  const side = (id: "front" | "back", limits: unknown, template: string) => ({
    template, instruction: "Calculate.", rowOrder: "authored",
    rows: [{ id, shape, limits, items }],
    ...(authoredExample && { rowFit: "balanced" }),
    ...(id === "front" && authoredExample && { authoredExample }),
  });
  const snapshot = {
    id: "middle-of-topic", format: 1, level: { id: "five", name: "5", contentRules: "source-content-v1" },
    topics: [{ id: "fractions", code: "5-1", title: "Fractions", sheets: ["practice"] }],
    sheets: [{ id: "practice", firstPage: 1, front: side("front", frontLimits, template), back: side("back", backLimits, backTemplate) }],
  };
  const book = {
    bookId: "test-layout", childId: "test-child", pageLayout: LEVEL_5_PAGE_LAYOUT,
    sheets: [{ sheetId: "practice", attempt: 1, qr: { front: "print-front", back: "print-back" } }],
  };
  return planBook({ snapshot, book });
}

it("starts short and long left-anchored fractions beside their numbers, with one answer column after the longest", () => {
  const template = sourceTemplate(TEMPLATES.get("book-guided-fractions")!);
  const places = sidePlaces(template, "back", 2).places.map(place => ({ ...place, leftAnchored: true as const }));
  const questions: Parameters<typeof fractionAdd.face>[0][] = [
    { operands: [{ whole: 3, top: 0, bottom: 1 }, { whole: 0, top: 10, bottom: 19 }] },
    { operands: [{ whole: 12, top: 15, bottom: 19 }, { whole: 3, top: 11, bottom: 19 }] },
  ];
  const rows = questions.map((question, i) => ({
    face: fractionAdd.face(question), answer: fractionAdd.answer(question), number: i + 1,
  }));
  const rail = bookGuidedColumn(places, rows);
  expect(rail?.left).toBeDefined();
  for (const [i, { face, answer, number }] of rows.entries()) {
    if (face.kind !== "equation") throw new Error("expected a fraction equation");
    const natural = bookGuidedPlace(places[i], face, answer, undefined, number)!;
    const layout = bookGuidedPlace(places[i], face, answer, rail, number)!;
    expect(layout.areas[0].answer.x).toBe(rail?.left);
    expect(layout.label).toEqual(natural.label);
    expect(layout.ink).toEqual(natural.ink);
    const gap = layout.areas[0].answer.x - right(layout.ink.at(-1)!.rect);
    if (i === 1) expect(gap).toBeCloseTo(WORKSHEET_EQUALS_BOX_GAP, 2);
    else expect(gap).toBeGreaterThan(WORKSHEET_EQUALS_BOX_GAP + 10);
  }
});

describe("a continuation that opens the printed book", () => {
  it("adds the panel and balanced rows to an existing LCM worksheet", () => {
    const plan = continuation("book-lcm-1x8", "lcm.pair", { numbers: { min: 2, max: 12 }, form: "nested" }, {
      backLimits: { numbers: { min: 13, max: 20 }, form: "any" },
    });
    expect(plan.ok ? [] : plan.problems).toEqual([]);
    if (!plan.ok) return;
    expect(plan.pages.map(page => [page.template, page.rowFit])).toEqual([
      ["example-book-lcm-1x8", "balanced"], ["book-lcm-1x8", "balanced"],
    ]);
    expect(levelFivePageMeasurements(plan.pages[0]).solution).toBe(true);
  });

  it("prints the denominator after the filled numerator in a rewrite Solution", () => {
    const plan = continuation("book-guided-fractions", "frac.rewrite", {
      bottom: { min: 2, max: 9 }, target: { min: 8, max: 30 }, mode: "one",
    });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const example = plan.pages[0].regions.find(region => region.role === "example");
    expect(example?.ink.filter(mark => mark.kind === "fill" && mark.color === "black")).toHaveLength(2);
  });

  it.skipIf(skipTypstTests())("fits eight guided rows under a compact Solution with a finished result", async () => {
    const plan = continuation("book-guided-fractions", "frac.add-guided", {
      bottom: { min: 2, max: 12 }, common: { min: 2, max: 24 }, relation: "double",
      regroup: "any", reduction: "any", pairs: "any", result: "any",
    });
    expect(plan.ok ? [] : plan.problems).toEqual([]);
    if (!plan.ok) return;
    const [page] = plan.pages;
    expect(page.regions.filter(region => region.role === "slot")).toHaveLength(8);
    expect(levelFivePageMeasurements(page).solution).toBe(true);
    const renderer = await openRenderer(testAssets());
    const pages = await fitDrawnWorkbookPages(renderer, [page]);
    const drawn = await renderer.render(pages);
    expect(checkLayout({ pages, items: plan.items, drawn, wholeBook: false })).toEqual([]);
  });
});

it.skipIf(skipTypstTests())("fits the second Solution line above all sixteen quotient-check items", async () => {
  const explanation = "Multiply the divisor by the quotient. Then add the remainder.";
  const plan = continuation("example-book-facts-2x8", "div.check", {
    dividend: { min: 18, max: 200 }, divisor: { min: 2, max: 9 }, remainder: "some",
  }, {
    items: 16, backTemplate: "book-facts-2x8",
    backLimits: { dividend: { min: 300, max: 480 }, divisor: { min: 2, max: 9 }, remainder: "some" },
    authoredExample: { equation: "32 × 7 + 5 = 229", explanation },
  });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  const renderer = await openRenderer(testAssets());
  const source = plan.pages[0];
  const pages = await fitDrawnWorkbookPages(renderer, [source]);
  const [page] = pages;
  const drawn = await renderer.render(pages);
  const panel = page.regions.find(region => region.role === "example")!;
  const line = drawn.texts.find(value => value.text === explanation)!;
  expect(page.regions.filter(region => region.role === "slot")).toHaveLength(16);
  expect(page.regions.filter(region => region.role === "answer").every(region => region.rect.w === 72 && region.rect.h === 40)).toBe(true);
  expect(line.end.x).toBeLessThan(right(panel.rect));
  expect(line.start.y + line.natural.below).toBeLessThan(bottom(panel.rect));
  expect(levelFivePageMeasurements(page).lastBoxBottom).toBeCloseTo(699.14);
  expect(checkLayout({ pages, items: plan.items, drawn, wholeBook: false })).toEqual([]);
  const outside = { ...panel, ink: panel.ink.map(mark => mark.kind === "text" && mark.text === explanation
    ? { ...mark, rect: { ...mark.rect, y: bottom(panel.rect) } } : mark) };
  const moved = { ...page, regions: page.regions.map(region => region === panel ? outside : region) };
  expect(checkPage(moved, plan.items)).toContain('Page 3: the ink of "example" is outside it.');
});

it.each([
  ["1/3 = 5/15 3/5 = 9/15", 1],
  ["1/2 = 3/6 2/3 = 4/6 1/6 = 1/6", 2],
  ["1 + 2 = 3; 7 - 2 = 5", 1],
  ["0.6 = 6/10 = 3/5, 0.35 = 35/100 = 7/20", 1],
  ["LCM(4, 6) = 12; 1/4 = 3/12; 5/6 = 10/12", 2],
  ["1/2 = 2/4 = 3/6", 0],
])("separates independent Solution equations in %s while preserving a single calculation chain", (equation, count) => {
  const panel = { x: 46, y: 20, w: 500, h: 72 };
  const equations = exampleInk(panel, null, "Solution", { equation, explanation: "Rewrite each fraction." })
    .filter(mark => mark.kind === "text" || mark.kind === "fill").slice(1, -1);
  const marks = equations.flatMap((mark, i) => mark.kind === "text" && mark.text === "·" ? [i] : []);
  expect(marks).toHaveLength(count);
  for (const index of marks) {
    const separator = equations[index].rect;
    const previous = Math.max(...equations.slice(0, index).map(mark => right(mark.rect)));
    const next = equations[index + 1].rect.x;
    expect(separator.x - previous).toBeGreaterThanOrEqual(10);
    expect(next - right(separator)).toBeGreaterThanOrEqual(10);
  }
});

it("separates simultaneous equations without changing single equations or prose", () => {
  const join = "\u00a0\u00a0·\u00a0\u00a0";
  expect(separatedFieldEquations("x+y=4;x-y=2")).toBe(`x+y=4${join}x-y=2`);
  expect(separatedFieldEquations("x=3, y=1")).toBe(`x=3${join}y=1`);
  expect(separatedFieldEquations("f(x, y) = x+y")).toBe("f(x, y) = x+y");
  expect(separatedFieldEquations("At x = -2, 7x - 2 = -16")).toBe("At x = -2, 7x - 2 = -16");
  expect(separatedFieldEquations("Find both numbers; check the sum")).toBe("Find both numbers,  check the sum");
});

it("puts a visible separator between companion Solutions", () => {
  const ink = exampleInk({ x: 46, y: 20, w: 500, h: 56 }, null, "Solution", {
    equation: "1 + 2 = 3", explanation: "Add the whole numbers.",
    companion: { equation: "8 + 19/20 = 8 19/20", explanation: "Add the fraction." },
  });
  expect(ink.filter(mark => mark.kind === "text" && mark.text === "·")).toHaveLength(1);
});

it.skipIf(skipTypstTests())("prints the worked quotient above the dividend's ones and refuses the old alignment", async () => {
  const [base] = exampleSheetBook().pages;
  const panel = base.regions.find(region => region.role === "example")!;
  const ink = exampleInk(panel.rect, null, "Solution", {
    equation: "65 ÷ 7 = 9 R2",
    explanation: "Multiply and subtract to find the remainder.",
    bracketDivision: { dividend: "65", divisor: "7", result: "9 R2", lines: ["65 − 63 leaves 2.", "The remainder is 2."] },
  });
  const renderer = await openRenderer(testAssets());
  async function measured(marks: typeof ink) {
    const { pdf } = await renderer.render([{ ...base, regions: [{ ...panel, ink: marks }] }]);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    const texts = read[0].ink.filter(ink => ink.kind === "text");
    const dividend = texts.find(run => run.text === "65")!;
    const quotient = texts.find(run => run.text === "9")!;
    const remainder = texts.find(run => run.text === "R2")!;
    expect(quotient.y).toBeLessThan(dividend.y);
    expect(remainder.x).toBeGreaterThan(dividend.x + dividend.w);
    return { offset: quotient.x + quotient.w - dividend.x - dividend.w, dividend };
  }
  const correct = await measured(ink);
  // The PDF's glyph advances include font kerning. A quarter point is below one screen pixel at 288 dpi.
  expect(Math.abs(correct.offset)).toBeLessThan(0.25);
  expect(divisionExamplePrintProblem(ink)).toBeUndefined();
  const shifted = ink.map(mark => mark.kind === "text" && mark.text === "9" ? {
    ...mark, rect: { ...mark.rect, x: correct.dividend.x },
  } : mark);
  expect((await measured(shifted)).offset).toBeLessThan(-10);
  expect(divisionExamplePrintProblem(shifted)).toContain("align the units digit");
  // The page check asks this of a book on the source content rules only. An issued book keeps its division examples.
  const page = { ...base, regions: base.regions.map(region => region === panel ? { ...region, ink: shifted } : region) };
  const named = (problems: readonly string[]) => problems.filter(problem => problem.includes("align the units digit"));
  expect(named(checkPage({ ...page, sourceLayout: true }, exampleSheetBook().items))).toHaveLength(1);
  expect(named(checkPage(page, exampleSheetBook().items))).toEqual([]);
});

it.skipIf(skipTypstTests())("fits a long Level 5 story without reducing work space or moving the bottom line", async () => {
  const snapshot = inventedSnapshotFile();
  snapshot.level = { id: "level-5", name: "5" };
  snapshot.topics[0].code = "5-1";
  const opener = snapshot.sheets[0].front;
  opener.template = "example-columns-2x3";
  for (const row of opener.rows) row.items = 3;
  const context = "During the afternoon, the group worked together to tidy the room, clear all the tables and set out the supplies for the next activity.";
  for (const question of snapshot.questions) {
    for (const phrasing of question.phrasings) {
      phrasing.tokens.unshift(...context.split(" ").map(word => ({ word })));
    }
  }
  const book = { ...inventedRequest, pageLayout: LEVEL_5_PAGE_LAYOUT };
  // Use the historical story fixture to isolate text reflow and writing space.
  const plan = planBook({ snapshot, book }, undefined, undefined, { legacyContent: true });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  const renderer = await openRenderer(testAssets());
  const pages = await fitDrawnWorkbookPages(renderer, plan.pages.slice(-2));
  const drawn = await renderer.render(pages);
  for (const page of pages) {
    const flows = page.regions.flatMap(region => region.ink.filter(mark => mark.kind === "flow"));
    expect(Math.max(...flows.map(mark => mark.rect.h))).toBeGreaterThan(COMPACT_STORY_FLOW);
    expect(page.regions.filter(region => region.role === "work").map(region => region.rect.h)).toEqual(Array(3).fill(COMPACT_STORY_WORK));
    expect(levelFivePageMeasurements(page).lastBoxBottom).toBeCloseTo(699.14);
  }
  expect(checkLayout({ pages, items: plan.items, drawn, wholeBook: false })).toEqual([]);
});
