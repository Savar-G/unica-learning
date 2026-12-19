import { expect, it } from "vitest";
import { mathToken, type BookItem, type PageModel } from "../../contract";
import { auditLevelSix, assertLevelSixRules, type RuleFace } from "./index";
import { printedAnswerGaps } from "./print";

const item = (number: number, text: string, answer = "5/6"): BookItem => ({
  id: `item-${number}`, sheetId: "test-s02", side: "front", rowId: `row-${number}`, number,
  shape: "frac.expression", shapeVersion: 1, question: {}, difficulty: 1, steps: [],
  face: { kind: "equation", tokens: [{ text }, { blank: "answer" }] },
  answer: { parts: [{ name: "answer", kind: "fraction", value: answer }] },
});

const model: PageModel = {
  id: "test", sheetId: "test-s02", side: "front", page: 2, attempt: 1, levelName: "6", topicCode: "6-11",
  topicTitle: "Combining two grouped fractions", instruction: "Calculate as shown.", template: "synthetic", qr: "",
  size: { w: 612, h: 792 }, captures: [], stackedWorking: true,
  regions: [{ role: "answer", id: "answer-1", item: "item-1", part: "answer", rect: { x: 200, y: 100, w: 50, h: 30 },
    ink: [{ kind: "outline", rect: { x: 200, y: 100, w: 50, h: 30 }, color: "#111", width: 1 }] }],
};

it("fails independently on defects across all eight rules", () => {
  const story: BookItem = { ...item(4, ""), face: { kind: "story", tokens: [
    mathToken("There are 3/8 L of paint. Add 7/3 L. Write an expression for the amount in the next bottle."),
  ], blank: "answer" } };
  const input: RuleFace = {
    model, items: [item(1, "1/2 + 1/3 =", "6/179"), item(2, "1/2 + 1/4 =", "0"), item(3, "1/2 + 1/5 ="), story],
    printed: { page: 2, equals: [{ x: 186, baseline: 113, advanceRight: 196 }], outlines: [{ bounds: [200, 100, 250, 130], stroke: 1 }],
      lines: [{ text: "(1)", bounds: [40, 107, 55, 115] }, { text: "Solution: 3 litres.", bounds: [40, 150, 100, 155] }] },
  };
  const result = auditLevelSix([input], "US");
  expect(new Set(result.hits.map(hit => hit.rule))).toEqual(new Set(["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"]));
  expect(result.hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: "single-number-change" }),
    expect.objectContaining({ code: "answer-denominator-cap" }),
    expect.objectContaining({ code: "zero-answer" }),
    expect.objectContaining({ code: "improper-story-fraction" }),
    expect.objectContaining({ code: "equals-box-clearance", question: 1 }),
    expect.objectContaining({ code: "missing-shown-example" }),
  ]));
  expect(() => assertLevelSixRules([input], "US")).toThrow(/US p2 R1/);
  expect(auditLevelSix([input], "CA").hits.filter(hit => hit.rule === "R8")).toEqual([]);
});

it("subtracts the half stroke and ignores equals outside the answer row", () => {
  const printed = { page: 2, lines: [], outlines: [{ bounds: [200, 100, 250, 130] as [number, number, number, number], stroke: 1 }],
    equals: [{ x: 186, baseline: 113, advanceRight: 195.5 }, { x: 186, baseline: 150, advanceRight: 196 }] };
  expect(printedAnswerGaps(model, printed)).toEqual([{ gap: 4, centerGap: 4.5, minimum: 4, question: undefined }]);
});

it("enforces 60 and simplified answers, using only a relevant ladder conversion exception", () => {
  const fromFraction = { ...item(1, "61/100 =", "0.61"), shape: "decimal.from-fraction" };
  const input: RuleFace = {
    model: { ...model, instruction: "Convert the fraction to a decimal." },
    items: [fromFraction, item(2, "3/4 + 5/67 =", "32/67"), item(3, "1/3 + 2/3 =", "4/4")],
    ladder: "Practise converting fractions whose denominators fit hundredths.",
    printed: { page: 2, lines: [], equals: [], outlines: [] },
  };
  const r3 = auditLevelSix([input], "CA").hits.filter(hit => hit.rule === "R3");
  expect(r3).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: "common-denominator-cap", question: 2 }),
    expect.objectContaining({ code: "answer-denominator-cap", question: 2 }),
    expect.objectContaining({ code: "unsimplified-answer", question: 3 }),
  ]));
  expect(r3.some(hit => hit.question === 1)).toBe(false);
  const reviewOnly = { ...input, ladder: "Review conversion through hundredths. Continue choosing the operation." };
  expect(auditLevelSix([reviewOnly], "CA").hits).toContainEqual(expect.objectContaining({ code: "common-denominator-cap", question: 1 }));
});

it("allows a small taught fraction conversion and the Canadian spelling", () => {
  const page: RuleFace = {
    model: { ...model, sheetId: "test-s01", topicCode: "6-20", instruction: "Convert the fraction to a decimal.",
      regions: [{ role: "example", id: "example", item: null, part: null, rect: { x: 0, y: 0, w: 100, h: 50 }, ink: [] }] },
    items: [{ ...item(1, "1/4 =", "0.25"), shape: "decimal.from-fraction" }],
    solution: "3/4 = 0.75",
    printed: { page: 2, lines: [{ text: "litres", bounds: [0, 0, 1, 1] }], equals: [], outlines: [] },
  };
  expect(auditLevelSix([page], "CA").hits).toEqual([]);
  expect(() => assertLevelSixRules([page], "US")).toThrow(/R8\/regional-spelling/);
});

it("catches repeated ordered operands across faces and an unintroduced story action", () => {
  const base: RuleFace = {
    model, printed: { page: 2, lines: [], equals: [], outlines: [] },
    items: [item(1, "1/4 + 1/3 ="), item(2, "1/6 + 1/4 ="), item(3, "1/5 + 1/8 =")],
  };
  const repeat: RuleFace = {
    ...base, model: { ...model, page: 3 },
    items: [item(1, "1/4 ÷ 1/3 ="), item(2, "1/6 ÷ 1/4 ="), item(3, "1/5 ÷ 1/8 =")],
  };
  const story: RuleFace = {
    ...base, model: { ...model, page: 4 },
    items: [{ ...item(1, ""), face: { kind: "story", tokens: [
      mathToken("The team keeps 1/2 of the water. What amount is used?"),
    ], blank: "answer" } }],
  };
  const { hits } = auditLevelSix([base, repeat, story], "US");
  expect(hits.filter(hit => hit.code === "cross-page-operand-pair").map(hit => hit.page)).toEqual([2, 3]);
  expect(hits).toContainEqual(expect.objectContaining({ page: 4, code: "unintroduced-reference" }));
});
