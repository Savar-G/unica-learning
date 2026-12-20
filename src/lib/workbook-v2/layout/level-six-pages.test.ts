import { describe, expect, it } from "vitest";
import invented from "../fixtures/snapshot-invented-topic.json";
import { LEVEL_6_PAGE_LAYOUT, REFERENCE_PAGE_ALIGNMENT } from "../build/book-input";
import { buildBook, PART_OF_BOOK, planBook, planPages } from "../build/build-book";
import { contentOf } from "../build/freeze-bank";
import { validateSnapshot } from "../bank/snapshot";
import { setItems } from "../bank/set-questions";
import { placeProblems } from "../checks/level-check";
import { bindSheet } from "../themes/sheets";
import { SHAPES } from "../shapes";
import { fitDrawnDayHeadings } from "./fit-day-heading";
import { fakeRenderer } from "../testing/fake-renderer";
import { levelSixPages } from "./level-six-pages";
import { checkPage } from "../checks/page-rules";
import { answerGapProblems } from "../checks/compact-answer-gaps";
import { questionRows } from "../checks/printed-answers";
import { placeTexts } from "../checks/texts";
import { WORKING_MATH } from "../contract";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { WORKSHEET_MATH_GAP } from "./worksheet-math-ink";
import { STACKED_WORKING_EQUALS_GAP } from "./stacked-working";

const side = (id: string, shape: string, limits: unknown, instruction: string) => ({
  template: WORKING_MATH, instruction,
  rows: [{ id, shape, limits, items: 3 }],
});
const snapshot = {
  id: "level-six-print-test", format: 1, level: { id: "six", name: "6" },
  topics: [{ id: "maths", code: "6-18", title: "Find the missing value", sheets: ["practice"] }],
  sheets: [{
    id: "practice", firstPage: 1,
    front: side("inverse", "eq.fraction-inverse", { equations: ["1/2 + x = 5/4", "1/3 + x = 2/3", "3/4 + x = 3"] }, "Find the missing value. Check it in the equation."),
    back: side("expression", "frac.expression", {
      expressions: ["(2/7 + 3/9) × (4/12 + 7/18)", "1/3 + 1/6", "2 1/2 + 3/4"],
    }, "Calculate and simplify."),
  }],
};
const book = {
  bookId: "print-test", childId: "test-child",
  sheets: [{ sheetId: "practice", attempt: 1, qr: { front: "print-front", back: "print-back" } }],
};

describe("Level 6 print layout", () => {
  it("keeps the given-x cue as words beside stacked fractions", () => {
    const front = side("substitute", "eq.fraction-inverse", {
      equations: ["x = 11/5. Work out x + 2/5", "x = 5/3. Work out x + 1/4", "x = 7/4. Work out x + 3/4"],
    }, "Put in the given x. Work out the value.");
    const input = { ...snapshot, sheets: [{ ...snapshot.sheets[0], front }] };
    const candidate = planBook({ snapshot: input, book: { ...book, pageLayout: LEVEL_6_PAGE_LAYOUT } });
    if (!candidate.ok) throw new Error(candidate.problems.join("\n"));
    const page = candidate.pages[0];
    expect(page.regions.find(region => region.role === "instruction")?.ink).toContainEqual(expect.objectContaining({
      kind: "math", notation: { kind: "var", name: "x" },
    }));
    for (const item of candidate.items.filter(item => item.side === "front")) {
      const own = page.regions.filter(region => region.item === item.id);
      expect(questionRows(own, item.face, page.template)).toEqual([expect.stringMatching(/^x = \d+\/\d+\. Work out x \+ \d+\/\d+=□$/)]);
      expect(own.find(region => region.role === "question")?.ink).toContainEqual(expect.objectContaining({ text: ". Work out" }));
      expect(own.find(region => region.role === "question")?.ink.filter(mark => mark.kind === "math")).toHaveLength(2);
    }
  });

  it("stacks fractions beside left anchors and aligns answer boxes without changing the questions", () => {
    const baseline = planBook({ snapshot, book: { ...book, pageLayout: REFERENCE_PAGE_ALIGNMENT } });
    const candidate = planBook({ snapshot, book: { ...book, pageLayout: LEVEL_6_PAGE_LAYOUT } });
    if (!baseline.ok) throw new Error(baseline.problems.join("\n"));
    if (!candidate.ok) throw new Error(candidate.problems.join("\n"));
    expect(candidate.items).toEqual(baseline.items);
    expect(baseline.pages[0].instruction).toMatch(/^Find the missing value/);
    expect(candidate.pages[0].instruction).toBe("Find x. Check it in the equation.");
    for (const page of candidate.pages) {
      const items = candidate.items.filter(item => item.side === page.side);
      expect(checkPage(page, items)).toEqual([]);
      const answers = page.regions.filter(r => r.role === "answer");
      expect(new Set(answers.map(r => r.rect.x)).size).toBe(1);
      for (const answer of answers) expect(answer.rect).toMatchObject({ w: 86.4, h: 62 });
      for (const item of items) {
        const own = page.regions.filter(r => r.item === item.id);
        const label = own.find(r => r.role === "label")!;
        const question = own.find(r => r.role === "question")!;
        const answer = own.find(r => r.role === "answer")!;
        const equals = question.ink.at(-1)!;
        expect(equals).toMatchObject({ kind: "text", text: "=" });
        expect(answer.rect.x - equals.rect.x - equals.rect.w).toBeGreaterThanOrEqual(WORKSHEET_MATH_GAP - 0.01);
        const reach = own.find(r => r.role === "reach")!;
        const work = own.find(r => r.role === "work")!;
        expect(question.ink[0].rect.x - label.rect.x - label.rect.w).toBeCloseTo(4.33);
        expect(question.ink.some(mark => mark.kind === "fill")).toBe(true);
        expect(question.ink.some(mark => mark.kind === "text" && mark.text.includes("/"))).toBe(false);
        expect(work.rect.y).toBeGreaterThanOrEqual(reach.rect.y + reach.rect.h - 0.01);
      }
    }
    const page = candidate.pages[0];
    const broken = structuredClone(page);
    const question = broken.regions.find(r => r.role === "question")!;
    const bar = question.ink.find(mark => mark.kind === "fill")!;
    bar.rect.y += 2;
    expect(checkPage(broken, candidate.items.filter(item => item.side === page.side))).toContainEqual(expect.stringContaining("must print"));
  });

  it.skipIf(skipTypstTests())("draws the original operands and preserves the independently solved answers", async () => {
    const renderer = await openRenderer(testAssets());
    const result = await buildBook({ snapshot, book: { ...book, pageLayout: LEVEL_6_PAGE_LAYOUT } }, renderer, PART_OF_BOOK);
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    const pages = result.pages.map(page => page.model);
    const placed = placeTexts(pages, (await renderer.report(pages)).texts);
    expect(answerGapProblems(placed)).toEqual([]);
    const first = placed.texts.find(text => text.region.role === "question" && text.drawn.text === "=" &&
      text.ink === text.region.ink.at(-1) && text.page.regions.some(region => region.role === "answer" &&
        region.item === text.region.item && Math.abs(region.rect.x - text.drawn.end.x - STACKED_WORKING_EQUALS_GAP) < 0.01))!;
    expect(first).toBeDefined();
    const short = { ...first, drawn: { ...first.drawn, end: { ...first.drawn.end, x: first.drawn.end.x + 3 } } };
    const broken = { ...placed, texts: placed.texts.map(text => text === first ? short : text) };
    expect(answerGapProblems(broken)).toEqual([{ page: first.page, region: first.region, gap: expect.closeTo(2.5) }]);
  });
});

it("prints numbered LCM, rename and sum directions on a mixed fraction side", () => {
  const front = {
    ...side("mixed", "frac.expression", {}, "Follow the direction for each group."),
    template: "working-mixed-6",
    rows: [
      { id: "pair", shape: "lcm.pair", limits: { numbers: { min: 2, max: 20 }, form: "shared-factor", pairs: [[4, 14]] }, items: 1 },
      { id: "trio", shape: "lcm.three", limits: { numbers: { min: 2, max: 36 }, multiple: { min: 4, max: 120 }, form: "coprime-third" }, items: 1 },
      { id: "rename", shape: "frac.rewrite-three", limits: { triples: ["1/3, 1/4, 1/6"] }, items: 1 },
      { id: "sum", shape: "frac.expression", limits: { expressions: ["1/3 + 1/4 + 1/6"] }, items: 1 },
    ],
  };
  const input = { ...snapshot, sheets: [{ ...snapshot.sheets[0], front }] };
  const candidate = planBook({ snapshot: input, book: { ...book, pageLayout: LEVEL_6_PAGE_LAYOUT } });
  if (!candidate.ok) throw new Error(candidate.problems.join("\n"));
  expect(candidate.pages[0].instruction).toBe("1–2 find the LCM. 3 fill in the numerators. 4 add and simplify.");
});

it.skipIf(skipTypstTests()).each(["CA", "US"])("checks Workbook 2's exact Level 6 column redo (%s)", async region => {
  const sheetId = "l6-t01-s03";
  const side = (id: string, values: readonly (readonly [number, number])[]) => ({
    instruction: "Multiply in columns. Align the partial products.",
    template: "columns-2x3-wide",
    rows: [{ id, shape: "mul.column-two-digit", items: values.length, limits: {
      a: { min: 11, max: 79 }, b: { min: 11, max: 39 }, product: { min: 100, max: 3000 },
      onesRowCarries: { min: 0, max: 2 }, tensRowCarries: { min: 0, max: 2 },
      addingRowsCarries: { min: 0, max: 2 }, digit: { min: 1, max: 3 },
      topEndsInZero: "allowed", bottomEndsInZero: "allowed", middleDigitZero: "never",
    } }],
    setQuestions: values.map(([a, b]) => ({ rowId: id, question: { a, b } })),
  });
  const validation = validateSnapshot(contentOf({
    ...invented, ...snapshot, id: "level-six-column-redo", defaultRegion: "CA",
    topics: [{ id: "multiplication", code: "6-1", title: "Multiplication and fraction review", sheets: [sheetId] }],
    sheets: [{ id: sheetId, firstPage: 5, front: side("multiplication", [[52, 12], [51, 15], [60, 16], [53, 18], [69, 30], [59, 21]]),
      back: side("review", [[31, 21], [41, 28], [61, 16], [69, 13], [54, 15], [68, 31]]) }],

  }));
  if (!validation.ok) throw new Error(validation.problems.join("\n"));
  const raw = validation.snapshot.sheets.get(sheetId)!;
  const sheet = bindSheet(raw, validation.snapshot.stories!, { region, interest: "default" });
  const prior = setItems(sheet, 1)!;
  const items = setItems(sheet, 2)!;
  expect(items.map(item => item.question)).toEqual(prior.map(item => item.question));
  const [redo] = levelSixPages([{ sheet, items, attempt: 2, levelName: "6", startsDay: true,
    qr: { front: "redo-front", back: "redo-back" } }]);
  const plan = planPages([redo], SHAPES);
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  const renderer = await openRenderer(testAssets());
  const [front] = await fitDrawnDayHeadings(fakeRenderer(), plan.pages);
  expect(front.attempt).toBe(2);
  expect(front.page).toBe(5);
  expect(plan.pages[0].regions.find(region => region.role === "heading")?.ink).toHaveLength(3);
  expect(front.regions.find(region => region.role === "heading")?.ink).toHaveLength(2);
  expect(placeProblems(front, redo.sheet.front.template, redo.items.filter(item => item.side === "front"))).toEqual([]);
  expect((await renderer.render([front])).images).toHaveLength(1);
});
