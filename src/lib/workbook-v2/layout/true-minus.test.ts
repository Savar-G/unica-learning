import { checkPrintedAnswers } from "../checks/printed-answers";
import { SHAPES } from "../shapes";
import { expect, test } from "vitest";
import { planBook } from "../build/build-book";
import { placeProblems } from "../checks/level-check";
import { checkPage } from "../checks/page-rules";
import { TEMPLATES } from "./templates";
import { withSourceMinus } from "./true-minus";
import { worksheetMathText } from "./worksheet-math-ink";
import { regionWithSourceMinus, regionWithTrueMinus } from "./true-minus";
import type { Region } from "../contract";

test("substitution prints a mathematical unary minus and superscript while preserving exact readback", () => {
  const mark = worksheetMathText("At x = -9, -x^2 (re-check)", 0, 20);
  const region: Region = { role: "question", id: "question", item: "one", part: null, rect: mark.rect, ink: [mark] };
  const printed = regionWithTrueMinus(region);
  expect(printed.ink[0]).toMatchObject({ text: "At x = −9, −x² (re-check)" });
  expect(regionWithSourceMinus(printed)).toEqual(region);
});

test("the Level 7 check requires the printed minus and checks the same arithmetic", () => {
  const front = {
    template: "example-book-left-working-math-6",
    instruction: "Subtract. Show your work.",
    mathSymbols: "true-minus",
    authoredExample: { equation: "3/4 - 1/4 = 1/2", explanation: "Subtract the numerators." },
    rows: [{ id: "practice", shape: "frac.expression", items: 1, limits: { expressions: ["4/5 - 1/5"] } }],
  };
  const plan = planBook({
    snapshot: {
      format: 1, id: "minus-print", level: { id: "level-7", name: "7" },
      topics: [{ id: "subtraction", code: "7-1", title: "Fraction operations review", sheets: ["lesson"] }],
      sheets: [{ id: "lesson", firstPage: 3, front, back: { ...front, rows: [{ ...front.rows[0], id: "review", limits: { expressions: ["5/7 - 2/7"] } }] } }],
    },
    book: { bookId: "minus-book", childId: "sample-child", sheets: [{ sheetId: "lesson", attempt: 1, qr: { front: "front", back: "back" } }] },
  });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  const [page] = plan.pages;
  const items = plan.items.filter(item => item.side === "front");
  const template = TEMPLATES.get(page.template)!;
  expect(checkPage(page, items)).toEqual([]);
  expect(placeProblems(page, template, items, null, null, null, front.authoredExample, true)).toEqual([]);
  const hyphen = withSourceMinus(page);
  expect(checkPage(hyphen, items)).toEqual(expect.arrayContaining([expect.stringContaining("must use the mathematical minus sign")]));
  expect(placeProblems(hyphen, template, items, null, null, null, front.authoredExample, true))
    .toEqual(expect.arrayContaining([expect.objectContaining({ slot: "example" })]));
});

test("signed integer print readback accepts the required true minus in the rendered page", () => {
  const face = (id: string) => ({
    template: "book-working-math-6", mathSymbols: "true-minus", instruction: "Multiply.",
    rows: [{ id, shape: "int.signed", items: 1, limits: {
      operation: "multiply", size: { min: 2, max: 3 }, negativeFirst: "only", negativeSecond: "only", negativeResult: "never",
    } }],
  });
  const plan = planBook({
    snapshot: {
      format: 1, id: "signed-print", level: { id: "level-7", name: "7" },
      topics: [{ id: "products", code: "7-7", title: "Signed products and powers", sheets: ["lesson"] }],
      sheets: [{ id: "lesson", firstPage: 3, front: face("practice"), back: face("review") }],
    },
    book: { bookId: "signed-book", childId: "sample-child", sheets: [{ sheetId: "lesson", attempt: 1, qr: { front: "front", back: "back" } }] },
  });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  expect(JSON.stringify(plan.pages)).toContain("−");
  expect(checkPrintedAnswers(plan.pages, plan.items, SHAPES)).toEqual([]);
});
