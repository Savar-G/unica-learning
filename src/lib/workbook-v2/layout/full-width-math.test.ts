import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { buildBook, PART_OF_BOOK, planBook } from "../build/build-book";
import { REFERENCE_PAGE_ALIGNMENT } from "../build/book-input";
import { checkBank } from "../build/check-bank";
import { EXAMPLE_WORKING_MATH, EXAMPLE_WORKING_STORIES, FULL_WIDTH_MATH, FULL_WIDTH_WIDE_ANSWER, POLYNOMIAL_EXAMPLE, PRINT_RULES, WORKING_MATH } from "../contract";
import inventedStories from "../fixtures/snapshot-invented-topic.json";
import { ROWS_BOTTOM } from "./beside-frame";
import { WORKSHEET_EQUALS_RIGHT_BEARING, WORKSHEET_MATH_GAP, worksheetMathInkRect } from "./worksheet-math-ink";
import { levelEightClearance } from "../checks/level-eight-style";
import { printedMathPages } from "./printed-maths";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";

const side = (id: string, shape: string, expressions: string[]) => ({
  template: FULL_WIDTH_MATH,
  instruction: "Calculate. Show your working.",
  rows: [{ id, shape, items: expressions.length, limits: { expressions } }],
});
const mixedDecimals = side("mixed-decimals", "decimal.expression", [
  "(0.2 + 1/5) × 3/4", "(0.4 - 1/5) ÷ 2/3", "(1/2 + 0.25) × 4/5", "0.25 + 2/3 × 3/5",
]);
const conversion = {
  id: "mixed-conversion", shape: "frac.to-mixed", items: 1,
  limits: { bottom: { min: 2, max: 5 }, whole: { min: 1, max: 3 }, wholeAnswer: "never", reduces: "never" },
};
const snapshot = {
  format: 1, id: "expression-practice", level: { id: "practice-level", name: "6" },
  topics: [{ id: "practice-topic", code: "6-1", title: "Exact calculations", sheets: ["practice-sheet"] }],
  sheets: [{
    id: "practice-sheet", firstPage: 1,
    front: side("grouped-fractions", "frac.expression", [
      "(1/2 + 1/3) × 3/5", "(1/3 + 1/6) ÷ 1/2", "(2/3 - 1/6) × 4/5",
      "(3/4 - 1/4) × (2/3 + 1/6)", "1/4 + (1/5 + 1/10) × 2/3", "3/4 - (1/3 - 1/6)",
    ]),
    back: { ...mixedDecimals, rowOrder: "authored", rows: [conversion, ...mixedDecimals.rows] },
  }],
};

function withSolution() {
  const [sheet] = snapshot.sheets;
  const [row] = sheet.front.rows;
  const expressions = [...row.limits.expressions.slice(0, -1), "(7/10 + 5/12) × (11/15 + 17/24)"].sort();
  const front = { ...sheet.front, template: EXAMPLE_WORKING_MATH, rows: [{ ...row, limits: { expressions } }],
    authoredExample: { equation: "(1/2 + 1/6) × 3/4 = 1/2", explanation: "Add in the parentheses. Then multiply." } };
  const back = { ...sheet.back, template: WORKING_MATH };
  return { ...snapshot, sheets: [{ ...sheet, front, back }] };
}

describe("full-width expression worksheets", () => {
  it("spreads full and partial sides with separate writing space and one scan reach per answer", () => {
    const plan = planBook({ snapshot, book: {
      bookId: "expression-book", childId: "test-child",
      sheets: [{ sheetId: "practice-sheet", attempt: 1, qr: { front: "front", back: "back" } }],
    } });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    for (const page of plan.pages) {
      const items = plan.items.filter(item => item.side === page.side);
      expect(items).toHaveLength(page.side === "front" ? 6 : 5);
      for (const item of items) {
        const own = page.regions.filter(region => region.item === item.id);
        const answer = own.find(region => region.role === "answer");
        const reach = own.find(region => region.role === "reach");
        const work = own.find(region => region.role === "work");
        if (!answer || !reach || !work) throw new Error(`Missing regions for ${item.id}`);
        expect(work.rect.y).toBeGreaterThanOrEqual(reach.rect.y + reach.rect.h);
        const [part] = item.answer.parts;
        expect(matchAnswer(part.value, part)?.result).toBe("right");
        expect(matchAnswer("0", part)?.result).toBe("wrong");
      }
      const last = page.regions.filter(region => region.role === "work").at(-1);
      expect(last && last.rect.y + last.rect.h).toBeCloseTo(700);
    }
  });

  it("keeps the worked panel above six rows and aligns the visible equals signs four points from the outline", () => {
    const plan = planBook({
      snapshot: withSolution(),
      book: { bookId: "opener-proof", childId: "test-child", sheets: [
        { sheetId: "practice-sheet", attempt: 1, qr: { front: "front", back: "back" } },
      ] },
    });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    for (const page of plan.pages) {
      const panel = page.regions.find(region => region.role === "example");
      if (page.side === "front") expect(panel?.ink.some(ink => ink.kind === "text" && ink.text === "Solution")).toBe(true);
      const answers = page.regions.filter(region => region.role === "answer");
      if (page.side === "front") {
        const long = page.regions.find(region => region.role === "question" && region.ink.some(ink => ink.kind === "text" && ink.text.includes("17/24")));
        const start = long?.ink[0], equals = long?.ink.at(-1);
        if (!start || !equals) throw new Error("Missing the folded equation");
        expect(equals.rect.y).toBeGreaterThan(start.rect.y);
      }
      expect(answers).toHaveLength(page.side === "front" ? 6 : 5);
      expect(new Set(answers.map(answer => answer.rect.x)).size).toBe(1);
      for (const work of page.regions.filter(region => region.role === "work")) {
        expect(work.rect.h).toBeGreaterThanOrEqual(2 * PRINT_RULES.workLine);
      }
      for (const answer of answers) {
        const prompt = page.regions.find(region => region.role === "question" && region.item === answer.item);
        const equals = prompt?.ink.at(-1);
        if (!equals || equals.kind !== "text" || equals.text !== "=") throw new Error("Missing equals sign");
        const ink = worksheetMathInkRect(equals);
        expect(answer.rect.x - PRINT_RULES.answer.outline / 2 - ink.x - ink.w).toBeCloseTo(WORKSHEET_MATH_GAP, 5);
      }
    }
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI)))("draws a Solution panel above whole-quantity stories", async () => {
    const story = inventedStories.sheets.find(sheet => sheet.id === "story-problems-1");
    if (!story) throw new Error("Missing invented stories");
    const front = { ...story.front, template: EXAMPLE_WORKING_STORIES,
      authoredExample: { equation: "28 × 1/2 = 14", explanation: "Multiply the whole amount by the fraction." } };
    const input = { ...inventedStories, topics: inventedStories.topics.map(topic => ({ ...topic, sheets: [story.id] })), sheets: [{ ...story, firstPage: 1, front }] };
    const report = await checkBank(input, await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 60_000);

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI)))("fits balanced written work above the footer", async () => {
    const [sheet] = snapshot.sheets;
    const [opener] = withSolution().sheets;
    const input = { ...snapshot, sheets: [{
      ...sheet,
      front: { ...opener.front, rowFit: "balanced" },
      back: { ...sheet.front, template: WORKING_MATH, rowFit: "balanced",
        rows: sheet.front.rows.map(row => ({ ...row, id: row.id + "-back" })) },
    }] };
    const book = await buildBook({ snapshot: input, book: {
      bookId: "balanced-work", childId: "test-child",
      sheets: [{ sheetId: sheet.id, attempt: 1, qr: { front: "front", back: "back" } }],
    } }, await openRenderer(testAssets()), PART_OF_BOOK);
    if (book.status !== "built") throw new Error(book.problems.join("\n"));
    expect(book.pages).toHaveLength(2);
    for (const { model } of book.pages) {
      const work = model.regions.filter(region => region.role === "work");
      const reach = model.regions.filter(region => region.role === "reach");
      expect(work).toHaveLength(6);
      expect(reach).toHaveLength(6);
      const lastWritingRegion = Math.max(...[...work, ...reach].map(region => region.rect.y + region.rect.h));
      expect(lastWritingRegion).toBeCloseTo(ROWS_BOTTOM);
      for (const region of work) expect(region.rect.h).toBeCloseTo(2 * PRINT_RULES.workLine);
      for (const region of model.regions.filter(region => region.role === "qr" || region.role === "footer")) {
        expect(lastWritingRegion).toBeLessThan(region.rect.y);
      }
    }
  }, 60_000);

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI))).each([
    ["regular", snapshot], ["worked", withSolution()],
  ])("checks printed grouped and mixed expressions at their widest on the %s layout", async (_name, input) => {
    const report = await checkBank(input, await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 60_000);
});

const factoringSide = (id: string, template: string, polynomials: string[]) => ({
  template,
  instruction: "Factor completely. Show your working.",
  rows: [{ id, shape: "poly.factor-quadratic", items: polynomials.length, limits: { polynomials } }],
});
const factoringSnapshot = (template: string) => ({
  format: 1, id: "factoring-sample", level: { id: "practice-level", name: "8" },
  topics: [{ id: "practice-topic", code: "8-18", title: "Factorization 3", sheets: ["practice-sheet"] }],
  sheets: [{
    id: "practice-sheet", firstPage: 341,
    front: factoringSide("front-factors", template, ["12x^2+2xy-2y^2", "2x^2-3x-2", "3x^2+5x-2"]),
    back: factoringSide("back-factors", template, ["2x^2-xy-y^2", "6x^2+4xy-2y^2"]),
  }],
});
const factoringPlan = (template: string) => planBook({ snapshot: factoringSnapshot(template), book: {
  bookId: "factoring-sample-book", childId: "test-child",
  sheets: [{ sheetId: "practice-sheet", attempt: 1, qr: { front: "front", back: "back" } }],
} });

describe("wide factoring answers", () => {
  it("admits a 13-character key and excludes working from every answer reach", () => {
    const narrow = factoringPlan(FULL_WIDTH_MATH);
    if (narrow.ok) throw new Error("The original template should refuse the long key");
    expect(narrow.problems.join("\n")).toContain("needs 13 characters in an answer");
    const plan = factoringPlan(FULL_WIDTH_WIDE_ANSWER);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.items.some(item => item.answer.parts[0].value === "2(3x-y)(2x+y)")).toBe(true);
    for (const page of plan.pages) {
      const answers = page.regions.filter(region => region.role === "answer");
      expect(answers).toHaveLength(page.side === "front" ? 3 : 2);
      expect(new Set(answers.map(region => region.rect.x)).size).toBe(1);
      for (const answer of answers) {
        const own = page.regions.filter(region => region.item === answer.item);
        const reach = own.find(region => region.role === "reach")!;
        const work = own.find(region => region.role === "work")!;
        expect(work.rect.y).toBeGreaterThanOrEqual(reach.rect.y + reach.rect.h);
      }
    }
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("prints the visible four-point gap and reads the answers back", async () => {
    const renderer = await openRenderer(testAssets());
    const plan = factoringPlan(FULL_WIDTH_WIDE_ANSWER);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    for (const page of plan.pages) {
      const { texts } = await renderer.report([page]);
      const equals = texts.filter(text => text.text === "=").sort((a, b) => a.start.y - b.start.y);
      const answers = page.regions.filter(region => region.role === "answer");
      expect(equals).toHaveLength(answers.length);
      for (const [index, answer] of answers.entries()) {
        const inkEnd = equals[index].end.x - WORKSHEET_EQUALS_RIGHT_BEARING;
        expect(answer.rect.x - PRINT_RULES.answer.outline / 2 - inkEnd).toBeCloseTo(4, 2);
      }
    }
    const result = await checkBank(factoringSnapshot(FULL_WIDTH_WIDE_ANSWER), renderer, { seeds: 1, requireFullPage: true });
    expect(result.problems).toEqual([]);
    expect(result.coverageFindings).toEqual([]);
  }, 60_000);
});


const stix = { printSymbols: true, mathStyle: "stix", fullAdvanceClearance: true };

it.skipIf(skipTypstTests())("fits one inline answer column after both prose/math prompts and equations", async () => {
  const front = {
    ...stix, template: FULL_WIDTH_WIDE_ANSWER, instruction: "Show your work.",
    rowOrder: "authored",
    rows: [
      { id: "substitute", shape: "alg.substitute-exact", items: 1, limits: { prompts: ["At x = -5, 5x^2 - 3x"] } },
      { id: "solve", shape: "eq.linear-exact", items: 1, limits: { equations: ["3x + 1 = 6x + 13"] } },
    ],
  };
  const input = { ...snapshot, sheets: [{ ...snapshot.sheets[0], front }] };
  const book = await buildBook({ snapshot: input, book: {
    bookId: "wide-stix", childId: "test-child", pageLayout: REFERENCE_PAGE_ALIGNMENT,
    sheets: [{ sheetId: "practice-sheet", attempt: 1, qr: { front: "front", back: "back" } }],
  } }, await openRenderer(testAssets()), PART_OF_BOOK);
  if (book.status !== "built") throw Error(book.problems.join("\n"));
  const answers = book.pages[0].model.regions.filter(region => region.role === "answer");
  expect(answers).toHaveLength(2);
  expect(answers[0].rect.x).toBeCloseTo(answers[1].rect.x);
});

it.skipIf(skipTypstTests())("gives a powered group room in the Solution headline", async () => {
  const front = {
    ...stix, template: POLYNOMIAL_EXAMPLE, instruction: "Simplify.",
    rows: [{ id: "practice", shape: "alg.power-monomials", items: 1, limits: { products: ["2(-2p^2)^2"] } }],
    exampleRow: { id: "example", shape: "alg.power-monomials", items: 1, limits: { products: ["3(-2s^2)^2"] } },
  };
  const input = { ...snapshot, sheets: [{ ...snapshot.sheets[0], front }] };
  const book = await buildBook({ snapshot: input, book: {
    bookId: "stix-headline", childId: "test-child", pageLayout: REFERENCE_PAGE_ALIGNMENT,
    sheets: [{ sheetId: "practice-sheet", attempt: 1, qr: { front: "front", back: "back" } }],
  } }, await openRenderer(testAssets()), PART_OF_BOOK);
  if (book.status !== "built") throw Error(book.problems.join("\n"));
  const [page] = printedMathPages([book.pages[0].model]);
  expect(levelEightClearance(page)).toEqual([]);
  expect(page.regions.find(region => region.role === "example")?.ink).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: "math", role: "example-maths" }),
  ]));
});
