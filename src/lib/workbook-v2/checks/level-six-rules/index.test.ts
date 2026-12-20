import { expect, it } from "vitest";
import { mathToken, type BookItem, type PageModel, type Region } from "../../contract";
import { PRINTED_ROLES } from "../../type-roles";
import { auditLevelSix, assertLevelSixRules, type RuleFace } from "./index";
import { storyArithmetic, storyStructure } from "./exercise-math";
import { printedAnswerGaps } from "./print";
import type { StoryBank } from "../../themes/types";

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

it("flags the original six repeated fractional factors in inverse equations", () => {
  const expressions = ["1/2 × x = 1", "1/2 × x = 2/3", "1/2 × x = 11/4", "1/2 × x = 13/8", "1/2 × x = 17/8", "1/2 × x = 13/10"];
  const page: RuleFace = {
    model: { ...model, page: 347, topicCode: "6-18" },
    items: expressions.map((text, i) => ({ ...item(i + 1, text), shape: "eq.fraction-inverse" })),
    printed: { page: 347, lines: [], equals: [], outlines: [] },
  };
  expect(auditLevelSix([page], "CA").hits).toContainEqual(expect.objectContaining({
    rule: "R1", code: "reused-first-operand", page: 347, question: 3,
  }));
});

it("flags upright variables in directions and questions in both the model and the PDF", () => {
  const instructionBox = { x: 110, y: 70, w: 200, h: 16 };
  const questionBox = { x: 110, y: 150, w: 200, h: 16 };
  const upright = (role: Region["role"], rect: Region["rect"], itemId: string | null): Region => ({
    id: role, role, rect, part: null, item: itemId,
    ink: [{ kind: "text", text: "x", rect, role: PRINTED_ROLES.tokens, align: "left" }],
  });
  const question = item(1, "1/2 × x");
  const page: RuleFace = {
    model: { ...model, topicCode: "6-18", instruction: "Find x.", regions: [
      upright("instruction", instructionBox, null), upright("question", questionBox, question.id),
    ] },
    items: [question],
    printed: { page: 2, equals: [], outlines: [], lines: [{
      text: "Find x.", bounds: [110, 70, 175, 86],
      spans: [{ text: "Find x.", font: "Geist-Regular", bounds: [110, 70, 175, 86] }],
    }] },
  };
  const checks = () => auditLevelSix([page], "CA").hits.filter(hit => hit.rule === "R7").map(hit => [hit.code, hit.question]);
  expect(checks()).toEqual([["upright-variable-x", undefined], ["pdf-upright-variable-x", undefined], ["upright-variable-x", 1]]);
  page.model.regions = page.model.regions.map(region => ({ ...region, ink: [{
    kind: "math", notation: { kind: "var", name: "x" }, rect: region.rect, role: PRINTED_ROLES.tokens, align: "left",
  }] }));
  page.printed.lines[0].spans = [{ text: "𝑥", font: "STIXTwoMath-Regular", bounds: [110, 70, 175, 86] }];
  expect(checks()).toEqual([]);
});

it("checks printed minus signs inside math without treating the topic code as subtraction", () => {
  const practice = item(1, "2 − 1/3 =");
  const page: RuleFace = {
    model: { ...model, topicCode: "6-7", regions: [{
      role: "question", id: "question", rect: { x: 110, y: 150, w: 160, h: 24 },
      item: practice.id, part: null, ink: [],
    }] },
    items: [practice],
    printed: { page: 2, equals: [], outlines: [], lines: [
      { text: "6-7 Parentheses before multiplication or division", bounds: [55, 30, 230, 50] },
      { text: "(1) 2 − 1/3 =", bounds: [88, 155, 190, 169] },
    ] },
  };
  const minusHits = () => auditLevelSix([page], "CA").hits.filter(hit => hit.code === "printed-hyphen-subtraction");
  expect(minusHits()).toEqual([]);
  page.printed.lines[1].text = "(1) 2 - 1/3 =";
  expect(minusHits()).toEqual([expect.objectContaining({ question: 1, detail: expect.stringContaining("2 - 1/3") })]);
});

it("measures row pitch at the printed labels even when a stacked numerator extends the line", () => {
  const items = ["0.525 =", "2.8 + 8/9 =", "0.225 ="].map((text, index) => item(index + 1, text));
  const labels = items.map(({ id, number }, index): Region => ({
    id: `label-${number}`, role: "label", item: id, part: null, ink: [], rect: { x: 58, y: 150 + 90 * index, w: 30, h: 20 },
  }));
  const page: RuleFace = {
    model: { ...model, regions: labels }, items,
    printed: { page: 2, equals: [], outlines: [], lines: labels.map(({ rect }, i) => ({
      text: `(${i + 1})`, bounds: [58, rect.y - (i === 1 ? 10 : 0), 120, rect.y + 20],
      spans: [{ text: `(${i + 1})`, font: "GeistMono", bounds: [58, rect.y, 88, rect.y + 20] }],
    })) },
  };
  const pitchFindings = () => auditLevelSix([page], "CA").hits.filter(hit => hit.code === "printed-row-pitch-spread");
  expect(pitchFindings()).toEqual([]);
  page.printed.lines[1].spans![0].bounds = [58, 245, 88, 265];
  expect(pitchFindings()).toHaveLength(1);
});

it("fails independently on defects across all eight rules", () => {
  const story: BookItem = { ...item(4, ""), face: { kind: "story", tokens: [
    mathToken("There are 3/8 L of paint. Add 7/3 L. Write an expression for the amount in the next bottle."),
  ], blank: "answer" } };
  const input: RuleFace = {
    model, items: [item(1, "1/2 + 1/3 + 1/7 =", "6/179"), item(2, "1/2 + 1/4 + 1/7 =", "0"), item(3, "1/2 + 1/5 ="), story],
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

it("allows two exercises to share one operand and rejects a front-to-back equivalent exercise", () => {
  const front = { ...model, page: 229, side: "front" as const, topicCode: "6-12" };
  const back = { ...front, page: 230, side: "back" as const };
  const printed = (page: number) => ({ page, lines: [], equals: [], outlines: [] });
  const audit = (items: BookItem[]) => auditLevelSix([
    { model: front, items: [item(1, "(1/2 + 1/5) × 3/7 =", "3/10")], printed: printed(229) },
    { model: back, items, printed: printed(230) },
  ], "CA").hits;
  const items = [item(1, "3/8 × 2/3 =", "1/4"), item(2, "2/3 × 4/5 =", "8/15"), item(3, "(6/12 + 1/5) × 3/7 =", "3/10")];
  expect(audit(items).filter(hit => hit.rule === "R1" && hit.code !== "denominator-majority").map(hit => hit.code))
    .toEqual(["front-back-repeat"]);
  expect(audit([...items, item(4, "5/7 × 2/3 =")])).toContainEqual(expect.objectContaining({ code: "reused-pair-operand", question: 4 }));
});

it("records standalone LCM answers and bounds them separately from fraction denominators", () => {
  const face = (page: number, items: BookItem[], solution?: string): RuleFace => ({
    model: { ...model, page, sheetId: page === 61 ? "test-s01" : "test-s02", topicCode: "6-4" }, items, solution,
    ladder: page === 63 ? "Practise listing multiples for a trio with a shared factor." : "Find the LCM.",
    printed: { page, lines: [], equals: [], outlines: [] },
  });
  const { hits, sizeBounds } = auditLevelSix([
    face(61, [item(1, "LCM(4,12) =", "12")], "LCM(3, 9, 36) = 36"),
    face(63, [item(1, "LCM(4,6,10) =", "60"), item(2, "LCM(4,6,14) =", "84"),
      item(3, "LCM(6,10,14) =", "210"), item(4, "1/4 + 1/21 =", "25/84")]),
  ], "CA");
  expect(hits.filter(hit => hit.code === "standalone-lcm-ceiling").map(hit => hit.question)).toEqual([3]);
  expect(hits.filter(hit => hit.code === "standalone-lcm-opener-size").map(hit => hit.question)).toEqual([2, 3]);
  expect(hits.filter(hit => hit.code === "common-denominator-cap").map(hit => hit.question)).toEqual([4]);
  expect(sizeBounds[0].standaloneLcm?.pages.map(page => page.answers)).toEqual([[12], [60, 84, 210]]);
});

it("checks story spacing and distinguishes visible brackets from a solver's internal grouping", () => {
  const story: BookItem = { ...item(1, "", "2/3"),
    question: { solver: { rational: { formula: "(a - b) × c", operands: ["4", "2", "1/3"], answer: "fraction" } } },
    face: { kind: "story", tokens: [mathToken("Raya has 4 m of string and cuts off 2 m. She uses 1/3 of the rest.")], blank: "answer" } };
  const slot: Region = { role: "slot", id: "slot-1", item: story.id, part: null, rect: { x: 45, y: 100, w: 400, h: 35 }, ink: [] };
  const page: RuleFace = { model: { ...model, regions: [slot] }, items: [story],
    printed: { page: 2, lines: [{ text: "1 1/6 m", bounds: [55, 115, 105, 128], mixedNumbers: [{ text: "1 1/6", gap: 3.25 }] }],
      equals: [], outlines: [] } };
  const codes = () => auditLevelSix([page], "CA").hits.map(hit => hit.code);
  expect(codes()).not.toContain("printed-story-mixed-number-gap");
  expect(codes()).not.toContain("whole-group");
  page.printed.lines[0].mixedNumbers![0].gap = 0;
  expect(codes()).toContain("printed-story-mixed-number-gap");
  page.printed.lines = [
    { text: "Each", bounds: [55, 102, 106, 114] },
    { text: "metre", bounds: [55, 119, 87, 131] },
  ];
  expect(codes()).not.toContain("isolated-unit-line");
  page.printed.lines[1].text = "meter";
  expect(auditLevelSix([page], "US").hits.map(hit => hit.code)).not.toContain("isolated-unit-line");
  page.printed.lines[0].text = "2 1/2";
  page.printed.lines[1].text = "m";
  expect(codes()).toContain("isolated-unit-line");
});

it("subtracts the half stroke and ignores equals outside the answer row", () => {
  const printed = { page: 2, lines: [], outlines: [{ bounds: [200, 100, 250, 130] as [number, number, number, number], stroke: 1 }],
    equals: [{ x: 186, baseline: 113, advanceRight: 195.5 }, { x: 186, baseline: 150, advanceRight: 196 }] };
  expect(printedAnswerGaps(model, printed)).toEqual([{ gap: 4, centerGap: 4.5, minimum: 4.8, question: undefined, measuredInk: false }]);
});

it("enforces 60 and simplified answers, using only a relevant ladder conversion exception", () => {
  const fromFraction = { ...item(1, "61/100 =", "0.61"), shape: "decimal.from-fraction" };
  const input: RuleFace = {
    model: { ...model, page: 385, instruction: "Convert the fraction to a decimal." },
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

it("allows taught fraction conversion and Canadian spelling while checking the worked range", () => {
  const page: RuleFace = {
    model: { ...model, sheetId: "test-s01", topicCode: "6-20", instruction: "Convert the fraction to a decimal.",
      regions: [{ role: "example", id: "example", item: null, part: null, rect: { x: 0, y: 0, w: 100, h: 50 }, ink: [] }] },
    items: [{ ...item(1, "1/4 =", "0.25"), shape: "decimal.from-fraction" }],
    solution: "3 3/4 = 3.75",
    printed: { page: 2, lines: [{ text: "litres", bounds: [0, 0, 1, 1] }], equals: [], outlines: [] },
  };
  expect(auditLevelSix([page], "CA").hits).toEqual([expect.objectContaining({ code: "solution-number-range" })]);
  expect(() => assertLevelSixRules([page], "US")).toThrow(/R8\/regional-spelling/);
});

it("flags identity operations and exact conversions with equal numerator and denominator", () => {
  const conversion = (number: number, top: number, bottom: number): BookItem => ({
    ...item(number, `${top}/${bottom} =`, String(top / bottom)),
    shape: "frac.to-mixed",
    question: { top, bottom },
  });
  const page: RuleFace = {
    model: { ...model, topicCode: "6-1" },
    items: [conversion(1, 9, 9), conversion(2, 12, 4), item(3, "2/3 × 1 =", "2/3")],
    printed: { page: 2, lines: [], equals: [], outlines: [] },
  };
  expect(auditLevelSix([page], "CA").hits.filter(hit => hit.rule === "R4").map(hit => [hit.question, hit.code])).toEqual([
    [1, "identity-quotient"],
    [3, "identity-operation"],
  ]);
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

it("treats preceding directions as story setup and checks bulk amounts in context", () => {
  const story = (number: number, text: string): BookItem => ({
    ...item(number, ""),
    face: { kind: "story", tokens: [mathToken(text)], blank: "answer" },
  });
  const page: RuleFace = {
    model: { ...model, topicCode: "6-13" },
    items: [
      story(1, "A bow needs 1 m of ribbon. Use 1/2 of a scrap first. Cut the rest from a roll. How much stays on the roll?"),
      story(2, "A bulk tank holds 120 litres of water. The bakers use 1/4 of the water. How much is left?"),
      story(3, "A cup holds 121 litres of water. Mina pours out 1/3 of the water. How much is left?"),
      story(4, "A bulk tank holds 310 litres of water. Elif uses 1/2 of the water. How much is left?"),
    ],
    printed: { page: 2, lines: [], equals: [], outlines: [] },
  };
  const stories = auditLevelSix([page], "CA").hits.filter(hit => hit.rule === "R5");
  expect(stories.map(hit => [hit.question, hit.code])).toEqual([
    [3, "proposed-realism-range"],
    [4, "proposed-realism-range"],
  ]);
});

it("finds near steps across changing skeletons, close slots, and denominator majorities", () => {
  const page: RuleFace = {
    model, printed: { page: 2, lines: [], equals: [], outlines: [] },
    items: [item(1, "10 + 1/7 + 3/7 ="), item(2, "14 + 2/7 ="), item(3, "19 - 4/7 ="),
      item(4, "2/5 × 3/5 ="), item(5, "3/5 × 4/5 ="), item(6, "4/7 × 8/9 =")],
  };
  const findings = auditLevelSix([page], "CA").hits;
  expect(findings).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: "near-operand-step", question: 3 }),
    expect.objectContaining({ code: "close-operand-pair", question: 5 }),
    expect.objectContaining({ code: "denominator-majority", detail: expect.stringContaining("/7 recurs in 4/6") }),
  ]));
  expect(findings.some(hit => hit.code === "denominator-majority" && hit.detail.startsWith("/5"))).toBe(false);
  expect(findings.filter(hit => hit.code === "close-operand-pair").map(hit => hit.question)).toEqual([5]);
});

it("counts written fraction denominators rather than decimal precision", () => {
  const page: RuleFace = {
    model, printed: { page: 2, lines: [], equals: [], outlines: [] },
    items: [item(1, "0.2 + 3/10 ="), item(2, "0.7 + 1/8 ="), item(3, "0.6 + 5/12 =")],
  };
  const majorities = () => auditLevelSix([page], "CA").hits.filter(hit => hit.code === "denominator-majority");
  expect(majorities()).toEqual([]);
  page.items = [item(1, "0.2 + 3/10 ="), item(2, "0.7 + 1/10 ="), item(3, "0.6 + 5/12 =")];
  expect(majorities()).toEqual([expect.objectContaining({ detail: expect.stringContaining("/10 recurs in 2/3") })]);
});

it("records the two ladder rows that teach converting written tenths", () => {
  const ladder = "Continue converting fractions with denominators that already match a decimal place.";
  const face = (page: number): RuleFace => ({
    model: { ...model, page, topicCode: "6-20" }, ladder,
    printed: { page, lines: [], equals: [], outlines: [] },
    items: [item(1, "1/10 ="), item(2, "3/10 ="), item(3, "7/10 =")],
  });
  for (const page of [381, 382]) {
    const result = auditLevelSix([face(page)], "US");
    expect(result.denominatorExemptions).toEqual([{ page, ladder }]);
    expect(result.hits.filter(hit => hit.code === "denominator-majority")).toEqual([]);
  }
  const other = face(381);
  other.items = [item(1, "1/5 ="), item(2, "2/5 ="), item(3, "3/5 =")];
  expect(auditLevelSix([other], "US").hits).toContainEqual(expect.objectContaining({ code: "denominator-majority" }));
  const later = auditLevelSix([face(383)], "US");
  expect(later.denominatorExemptions).toEqual([]);
  expect(later.hits).toContainEqual(expect.objectContaining({ code: "denominator-majority" }));
});

it("checks each practice item and only exempts declared ladder review rows", () => {
  const items = [
    { ...item(1, "(1/2 + 1/3) × (1/5 + 2/7) ="), rowId: "b-practice-1" },
    { ...item(2, "(1/2 + 1/3) × 1/5 ="), rowId: "b-practice-2" },
    { ...item(3, "(2/3 + 1/4) × 1/6 ="), rowId: "b-review-3" },
  ];
  const page: RuleFace = { model, items, printed: { page: 2, lines: [], equals: [], outlines: [] } };
  const wrong = (face: RuleFace) => auditLevelSix([face], "CA").hits
    .filter(hit => hit.code === "missing-topic-skill").map(hit => hit.question);
  expect(wrong(page)).toEqual([2, 3]);
  expect(wrong({ ...page, ladder: "Start with review of a previous skill at the top. Continue combining two groups." })).toEqual([2]);
});

it("flags a sheet jump below the absolute LCD cap", () => {
  const first: RuleFace = { model: { ...model, page: 101, sheetId: "test-s01", topicCode: "6-6" },
    items: [item(1, "1/7 + 2/7 - 2/7 =")], printed: { page: 101, lines: [], equals: [], outlines: [] } };
  const second: RuleFace = { ...first, model: { ...first.model, page: 102, side: "back" }, items: [item(1, "1/9 + 2/9 - 2/9 =")] };
  const third: RuleFace = { ...first, model: { ...first.model, page: 103, sheetId: "test-s02" }, items: [item(1, "1/3 + 1/4 - 1/5 =")] };
  const fourth: RuleFace = { ...first, model: { ...first.model, page: 121, topicCode: "6-7" }, items: [item(1, "1/2 + 2/5 - 2/7 =")] };
  const jumps = auditLevelSix([first, second, third, fourth], "CA").hits.filter(hit => hit.code === "sheet-size-jump");
  expect(jumps).toEqual([expect.objectContaining({ page: 103, detail: expect.stringContaining("LCD 9 → 60") })]);
});

it("records only the ladder's required jump to 2 for whole-minus-mixed practice", () => {
  const face = (page: number, sheetId: string, expression: string, ladder?: string): RuleFace => ({
    model: { ...model, page, sheetId, topicCode: "6-7" }, items: [item(1, expression, "1/63")],
    ladder, printed: { page, lines: [], equals: [], outlines: [] },
  });
  const before = face(123, "test-s02", "(5/6 − 1/6) × 2/3 =");
  const front = { ...face(125, "test-s03", "(2 − 1 1/4) × 2/3 =", "Practise multiplying after subtracting a mixed number from a whole."),
    solution: "(2 − 1 1/10) × 2/3 = 9/10 × 2/3 = 3/5" };
  const back = face(126, "test-s03", "(2 − 1 1/5) × 2/3 =", "Continue multiplying after subtracting a mixed number from a whole.");
  const audit = (first = front, second = back) => auditLevelSix([before, first, second], "CA");
  expect(audit().sizeBounds[0].exceptions).toEqual([front, back].map(({ model, ladder }) => ({
    page: model.page, ladder, metric: "maxOperand", from: 5 / 6, to: 2,
  })));
  expect(audit().hits.filter(hit => hit.page === 125 && hit.rule === "R3").map(hit => hit.code)).toEqual(["answer-denominator-cap"]);
  const larger = { ...front, items: [item(1, "(3 − 1 4/5) × 3/13 =", "18/65")] };
  expect(audit(larger).hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ page: 125, code: "sheet-size-jump", detail: expect.stringContaining("largest operand 0.83333 → 3") }),
    expect.objectContaining({ page: 125, code: "common-denominator-cap" }),
    expect.objectContaining({ page: 125, code: "teaching-practice-exceeds-solution" }),
  ]));
  expect(audit(front, { ...back, ladder: undefined }).sizeBounds[0].exceptions).toEqual([]);
  expect(audit({ ...front, solution: "(2/3 + 1/6) × 3/4 = 5/8" }).hits).toContainEqual(
    expect.objectContaining({ page: 125, code: "whole-minus-mixed-solution" }),
  );
});

it("sizes a given-x Solution using its substitution and its expression", () => {
  const face: RuleFace = {
    model: { ...model, page: 341, sheetId: "l6-t18-s01", topicCode: "6-18" },
    solution: "x = 19/4. x + 5/6 = 57/12 + 10/12 = 67/12",
    items: [
      { ...item(1, "x = 11/6. Work out x + 2/3 =", "2 1/2"), shape: "eq.fraction-inverse" },
      { ...item(2, "x = 23/4. Work out x + 1/2 =", "6 1/4"), shape: "eq.fraction-inverse" },
    ],
    printed: { page: 341, lines: [], equals: [], outlines: [] },
  };
  const { hits } = auditLevelSix([face], "CA");
  expect(hits.filter(hit => hit.code === "opener-exceeds-solution").map(hit => hit.question)).toEqual([2]);
});

it("exempts decimal place value while enforcing written fraction and answer denominators", () => {
  const base: RuleFace = { model: { ...model, topicCode: "6-16" },
    items: [item(1, "(1/3 + 0.24) =", "43/75"), item(2, "(1/61 + 0.2) =", "0.25"),
      item(3, "(1/25 + 0.032) =", "0.072")], printed: { page: 2, lines: [], equals: [], outlines: [] } };
  const result = auditLevelSix([base], "CA");
  expect(result.hits.filter(hit => hit.code === "common-denominator-cap").map(hit => hit.question)).toEqual([2]);
  expect(result.hits.filter(hit => hit.code === "answer-denominator-cap").map(hit => hit.question)).toEqual([1]);
  expect(result.sizeBounds[0].commonDenominator).toBe(61);
  const thousandths: RuleFace = { ...base, model: { ...base.model, page: 387, topicCode: "6-20" },
    items: [{ ...item(1, "1/100 =", "0.010"), shape: "decimal.from-fraction" },
      { ...item(2, "1/125 =", "0.008"), shape: "decimal.from-fraction" },
      { ...item(3, "1/80 =", "0.0125"), shape: "decimal.from-fraction" }],
    ladder: "Practise converting terminating fractions through thousandths." };
  expect(auditLevelSix([thousandths], "CA").hits.filter(hit => hit.code === "common-denominator-cap").map(hit => hit.question)).toEqual([2, 3]);
});

it("bounds answer primes, opener answers, intermediate LCDs and negative work", () => {
  const page: RuleFace = {
    model: { ...model, page: 235, sheetId: "test-s01" },
    items: [
      item(1, "1.1 ÷ 0.43 ÷ 1/7 =", "17 39/43"),
      item(2, "(5/6 × 11/12) + (11/12 × 5/6) =", "1 19/36"),
      item(3, "1/4 × (3/4 - (3/4 - 7/8)) =", "7/32"),
      item(4, "(5/12 × 11/12) + (11/12 × 11/12) =", "1 2/9"),
      item(5, "17/18 ÷ 4 13/18 × 1/6 =", "1/30"),
    ],
    printed: { page: 235, lines: [], equals: [], outlines: [] },
  };
  const hits = auditLevelSix([page], "US").hits.filter(hit => hit.rule === "R3");
  expect(hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ question: 1, code: "answer-denominator-prime-factor" }),
    expect.objectContaining({ question: 3, code: "opener-answer-denominator-cap" }),
    expect.objectContaining({ question: 3, code: "negative-intermediate" }),
    expect.objectContaining({ question: 4, code: "intermediate-common-denominator-cap", detail: expect.stringContaining("144") }),
  ]));
  expect(hits.some(hit => hit.question === 5 && hit.code === "answer-denominator-prime-factor")).toBe(false);
});

it("checks bracket values and cancellation after substituting the algebra answer", () => {
  const page: RuleFace = {
    model: { ...model, page: 355, topicCode: "6-18" },
    items: [
      { ...item(1, "(x - 11/12) × 1/12 = 1/12", "1 11/12"), shape: "eq.fraction-inverse",
        question: { equation: "(x - 11/12) × 1/12 = 1/12" } },
      { ...item(2, "(x - 1/4 + 1/4) = 3/4", "3/4"), shape: "eq.fraction-inverse",
        question: { equation: "(x - 1/4 + 1/4) = 3/4" } },
      item(3, "1 + 1/9 ÷ 1/9 =", "2"),
      item(4, "3/4 + (1/3 - 1/3) =", "3/4"),
    ],
    printed: { page: 355, lines: [], equals: [], outlines: [] },
  };
  const outcomes = auditLevelSix([page], "CA").hits.filter(hit => hit.rule === "R4");
  expect(outcomes).toEqual(expect.arrayContaining([
    expect.objectContaining({ question: 1, code: "whole-group", detail: expect.stringContaining("= 1") }),
    expect.objectContaining({ question: 2, code: "equation-cancels-to-right-side" }),
    expect.objectContaining({ question: 2, code: "additive-cancellation" }),
    expect.objectContaining({ question: 3, code: "self-division" }),
    expect.objectContaining({ question: 4, code: "whole-group", detail: expect.stringContaining("= 0") }),
  ]));
});

it("finds repeated trailing groups, mixed-number pairs and decimal digit patterns", () => {
  const practice = ["(3/4 - 1/2) ÷ 1/3 × 1/2 =", "(2/3 - 1/2) ÷ 1/3 × 1/2 =", "1/6 ÷ 1/3 × 1/2 =",
    "1/10 × 1/2 ÷ 2 4/5 =", "1/10 × 1/2 ÷ 2 7/10 ="];
  const decimal = ["2.3", "2.301", "3.2", "2.1"];
  const pages: RuleFace[] = [
    { model, items: practice.map((text, i) => item(i + 1, text)), printed: { page: 2, lines: [], equals: [], outlines: [] } },
    { model: { ...model, page: 262, topicCode: "6-14" },
      items: decimal.map((text, i) => ({ ...item(i + 1, text), shape: "decimal.place-name" })),
      printed: { page: 262, lines: [], equals: [], outlines: [] } },
  ];
  expect(auditLevelSix(pages, "CA").hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ question: 2, code: "repeated-group" }),
    expect.objectContaining({ question: 3, code: "repeated-group" }),
    expect.objectContaining({ question: 5, code: "single-number-change" }),
    expect.objectContaining({ page: 262, code: "decimal-digit-counting-pattern" }),
  ]));
});

it("compares the rendered equals ink instead of the text advance when both are available", () => {
  const evidence = { page: 2, lines: [], outlines: [{ bounds: [200, 100, 250, 130] as [number, number, number, number], stroke: 1 }],
    equals: [{ x: 186, baseline: 112, advanceRight: 196, inkRight: 193 }] };
  expect(printedAnswerGaps(model, evidence)).toEqual([expect.objectContaining({ gap: 6.5, measuredInk: true })]);
});

it("needs separate partial-product lines under two-digit column multiplication", async () => {
  const { columnPlace, columnWithPartialProducts } = await import("../../layout/column-places");
  const { itemRegions } = await import("../../layout/build-pages");
  const { questionRows } = await import("../printed-answers");
  const column: BookItem = {
    ...item(1, ""), shape: "mul.column-two-digit", face: { kind: "column", top: "21", sign: "×", bottom: "14" },
    answer: { parts: [{ name: "answer", kind: "whole-number", value: "294" }] },
  };
  const plain = columnPlace("front", 5, 0, 324);
  const regionsOf = (place: typeof plain) => itemRegions(place, column, name => name);
  const example: Region = { id: "example", role: "example", rect: { x: 60, y: 90, w: 480, h: 100 }, item: null, part: null, ink: [] };
  const face = (regions: Region[], started: boolean): RuleFace => ({
    model: { ...model, page: 1, topicCode: "6-1", regions: started ? [example, ...regions] : regions },
    items: [column], printed: { page: 1, lines: [], equals: [], outlines: [] },
  });
  const codes = (page: RuleFace) => auditLevelSix([page], "CA").hits.filter(hit => hit.rule === "R6").map(hit => hit.code);
  const started = regionsOf(columnWithPartialProducts(plain, true, false));
  const independent = regionsOf(columnWithPartialProducts(plain, false, false));
  const beside = regionsOf(columnWithPartialProducts(plain, false, true));
  expect(codes(face(started, true))).toEqual([]);
  expect(codes(face(independent, false))).toEqual([]);
  expect(codes(face(beside, false))).toEqual([]);
  expect(started.find(region => region.role === "guide")!.ink.flatMap(ink => ink.kind === "text" ? [ink.text] : [])).toEqual(["8", "4"]);
  expect(codes(face(regionsOf(plain), false))).toEqual(["column-partial-product-rows"]);
  expect(codes(face(started, false))).toEqual(["column-partial-product-cue"]);
  expect(codes(face(independent, true))).toEqual(["column-partial-product-cue"]);
  const rows = (regions: Region[]) => questionRows(regions, column.face);
  expect(rows(started)).toEqual(rows(regionsOf(plain)));
  expect(rows(beside)).toEqual(rows(regionsOf(plain)));
  const guide = started.find(region => region.role === "guide")!;
  const rule = started.find(region => region.role === "question")!.ink.find(ink => ink.kind === "fill")!.rect;
  const firstLine = guide.ink.find(ink => ink.kind === "fill")!.rect;
  for (const digit of guide.ink.filter(ink => ink.kind === "text")) {
    expect(digit.rect.h).toBeGreaterThanOrEqual(13.5);
    expect(digit.rect.y).toBeGreaterThanOrEqual(rule.y + rule.h);
    expect(digit.rect.y + digit.rect.h).toBeLessThanOrEqual(firstLine.y);
  }
  const { reserveWorkingLines } = await import("../../layout/row-fit");
  const { WORKING_MIXED } = await import("../../contract");
  const besidePlace = columnWithPartialProducts(plain, false, true);
  const slot: Region = { id: "slot-1", role: "slot", rect: besidePlace.slot, item: column.id, part: null, ink: [] };
  const reserved = reserveWorkingLines({ ...model, template: WORKING_MIXED, regions: [slot, ...beside] });
  expect(reserved.regions.find(region => region.role === "work")!.rect.h).toBeGreaterThanOrEqual(120);
});

it("gives each partial-product writing row at least the height of the printed digits", async () => {
  const { columnPlace, columnWithPartialProducts } = await import("../../layout/column-places");
  const { itemRegions } = await import("../../layout/build-pages");
  const column: BookItem = {
    ...item(1, ""), shape: "mul.column-two-digit", face: { kind: "column", top: "21", sign: "×", bottom: "14" },
    answer: { parts: [{ name: "answer", kind: "whole-number", value: "294" }] },
  };
  const example: Region = { id: "example", role: "example", rect: { x: 60, y: 90, w: 480, h: 100 }, item: null, part: null, ink: [] };
  const started = itemRegions(columnWithPartialProducts(columnPlace("front", 5, 0, 324), true, false), column, name => name);
  const face = (regions: Region[]): RuleFace => ({
    model: { ...model, page: 1, topicCode: "6-1", regions: [example, ...regions] },
    items: [column], printed: { page: 1, lines: [], equals: [], outlines: [] },
  });
  const codes = (regions: Region[]) => auditLevelSix([face(regions)], "CA").hits.filter(hit => hit.rule === "R6").map(hit => hit.code);
  const question = started.find(region => region.role === "question")!;
  const rule = question.ink.find(ink => ink.kind === "fill")!.rect;
  const digits = Math.max(...question.ink.filter(ink => ink.kind === "text").map(ink => ink.rect.h));
  const lines = started.find(region => region.role === "guide")!.ink.filter(ink => ink.kind === "fill").map(ink => ink.rect);
  expect(lines[0].y - rule.y - rule.h).toBeGreaterThanOrEqual(digits);
  expect(lines[1].y - lines[0].y - lines[0].h).toBeGreaterThanOrEqual(digits);
  expect(codes(started)).toEqual([]);
  const squeezed = started.map(region => region.role !== "guide" ? region : {
    ...region, ink: region.ink.map(ink => ink.kind !== "fill" ? ink : { ...ink, rect: { ...ink.rect, y: ink.rect.y - (ink.rect.y > lines[0].y ? 2 : 1) * 10 } }),
  });
  expect(codes(squeezed)).toEqual(expect.arrayContaining(["column-writing-row-height", "column-partial-product-cue-touches"]));
});

it("compares story structure by quantity roles and the question asked, not arithmetic alone", () => {
  const story = (formula: string, operands: string[], text: string): BookItem => ({
    ...item(1, ""),
    question: { solver: { rational: { formula, operands, answer: "fraction" } }, tokens: text.split(/(\d+ \d+\/\d+|\d+\/\d+|\d+)/)
      .flatMap((part, i) => i % 2 ? [{ kind: "math", pieces: [part] }] : part.split(" ").filter(Boolean).map(word => ({ kind: "word", pieces: [word] }))) },
  });
  const stock = story("a + b - c", ["3 1/2", "1 1/5", "2 1/4"], "Ken has 3 1/2 L of milk. He adds 1 1/5 L and uses 2 1/4 L. How much milk is left?");
  const sameRoles = story("a + b - c", ["4 2/15", "1 8/15", "2 4/15"], "Ruth has 4 2/15 L of stock, adds 1 8/15 L and uses 2 4/15 L. How much stock is left?");
  const boxes = story("a + b - c", ["4", "3/8", "1"], "Nia has 4 full boxes and 3/8 of a box. She gives away 1 box. How many boxfuls are left?");
  const refill = story("a - b + c", ["3 1/2", "2 1/4", "1 1/5"], "Ken has 3 1/2 L of milk. He uses 2 1/4 L and adds 1 1/5 L. How much milk does Ken have now?");
  expect(storyStructure(stock)).toBe("-(+(measure,measure),measure)→measure");
  expect(storyStructure(sameRoles)).toBe(storyStructure(stock));
  expect(storyArithmetic(boxes)).toBe(storyArithmetic(stock));
  expect(storyStructure(boxes)).toBe("-(+(count,part),count)→count");
  expect(storyStructure(refill)).toBe("+(-(measure,measure),measure)→measure");
});

it("lets a single-operand Solution sit at the top of the practice band but not outside it", () => {
  const face = (page: number, topicCode: string, solution: string, values: string[]): RuleFace => ({
    model: { ...model, page, topicCode, sheetId: `band-${page}` },
    items: values.map((value, i) => ({ ...item(i + 1, value), sheetId: `band-${page}`, shape: "decimal.place-name" })),
    printed: { page, lines: [], equals: [], outlines: [] }, solution,
  });
  const range = (faces: RuleFace[]) => auditLevelSix(faces, "CA").hits.filter(hit => hit.code === "solution-number-range").map(hit => hit.page);
  expect(range([face(261, "6-14", "8.317 = 8 + 3/10 + 1/100 + 7/1000", ["3.1", "7.26", "5.151", "8.107"])])).toEqual([]);
  expect(range([face(381, "6-20", "7 9/10 = 7.9", ["1/10", "4 9/10", "2 9/10", "5 7/10"])])).toEqual([]);
  expect(range([face(261, "6-14", "8.317 = 8 + 3/10 + 1/100 + 7/1000", ["0.31", "0.72", "0.45", "0.86"])])).toEqual([261]);
  expect(range([face(261, "6-14", "2.104 = 2 + 1/10 + 4/1000", ["3.1", "7.26", "5.151", "8.107"])])).toEqual([261]);
});

const storyItem = (number: number, formula: string, operands: string[], text: string, ids = { question: `story-${number}`, phrasing: "worked" }): BookItem => ({
  ...item(number, ""),
  face: { kind: "story", tokens: [mathToken(text)], blank: "answer" },
  question: { ...ids, solver: { rational: { formula, operands, answer: "fraction" } }, tokens: text.split(/(\d+ \d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)/)
    .flatMap((part, i) => i % 2 ? [{ kind: "math", pieces: [part] }] : part.split(" ").filter(Boolean).map(word => ({ kind: "word", pieces: [word] }))) },
});

it("exempts ladder-required story structures from the cross-topic owner but not from a reused context", () => {
  const storyFace = (page: number, topicCode: string, ladder: string | undefined, stories: BookItem[]): RuleFace => ({
    model: { ...model, page, topicCode, sheetId: `story-${page}` }, ladder,
    items: stories.map(story => ({ ...story, sheetId: `story-${page}` })),
    printed: { page, lines: [], equals: [], outlines: [] },
  });
  const owner = storyFace(39, "6-2", undefined, [storyItem(1, "a × b", ["2 1/2", "3/7"], "Jun has 2 1/2 L of yellow paint. He uses 3/7 of it on a sign. How much paint goes on the sign?")]);
  const share = "Then practise identifying the whole and the fraction.";
  const required = storyFace(321, "6-17", share, [storyItem(1, "a × b", ["30", "1/2"], "There are 30 L of soapy water in a tank. Ana uses 1/2 of the water to wash the floor. How much water does she use?")]);
  const copied = storyFace(322, "6-17", share, [storyItem(1, "a × b", ["28", "1/4"], "Mia has 28 L of yellow paint. She uses 1/4 of it on a sign. How much paint goes on the sign?")]);
  const unrequired = storyFace(101, "6-6", undefined, [storyItem(1, "a × b", ["4 1/2", "2/3"], "Leo has 4 1/2 L of juice. He pours 2/3 of it into cups. How much juice is in the cups?")]);
  const codes = (faces: RuleFace[]) => auditLevelSix(faces, "CA").hits
    .filter(hit => hit.code === "cross-topic-story-structure" || hit.code === "cross-topic-story-context").map(hit => [hit.page, hit.code]);
  expect(codes([owner, required])).toEqual([]);
  expect(codes([owner, copied])).toEqual([[322, "cross-topic-story-context"]]);
  expect(codes([owner, unrequired])).toEqual([[101, "cross-topic-story-structure"]]);
});

it("finds a story quantity printed with a bare unit symbol instead of the region's unit token", () => {
  const text = "Kai has 3/4 m of twine and uses 1/4 m. How much is left?";
  const story = storyItem(1, "a - b", ["3/4", "1/4"], text, { question: "twine", phrasing: "worked" });
  const bank = (tokens: { kind: "word" | "math"; text: string }[]) => ({ questions: new Map([["twine", { phrasings: [{ id: "worked", tokens }] }]]) }) as unknown as StoryBank;
  const words = (line: string) => line.split(" ").map(word => /^\[[a-d]\]$/.test(word) ? { kind: "math" as const, text: word } : { kind: "word" as const, text: word });
  const face: RuleFace = { model: { ...model, topicCode: "6-6" }, items: [story], printed: { page: 2, lines: [], equals: [], outlines: [] } };
  const bare = (stories: StoryBank) => auditLevelSix([face], "CA", stories).hits.filter(hit => hit.code === "bare-unit-symbol").map(hit => hit.detail);
  expect(bare(bank(words("Kai has [a] m of twine and uses [b] m. How much is left?")))).toEqual([
    "[a] m prints a unit symbol without the region's unit token", "[b] m. prints a unit symbol without the region's unit token"]);
  expect(bare(bank(words("Kai has [a] [units.metre-symbol] of twine and uses 1/4m. How much is left?")))).toEqual([
    "1/4m. prints a unit symbol without the region's unit token"]);
  expect(bare(bank(words("Kai has [a] [units.metre-symbol] of twine and uses [b] [units.metre-symbol]. How much is left?")))).toEqual([]);
});

it("finds a story that counts one noun while its answer label names another", () => {
  const labelled = (text: string, unit: string): BookItem => {
    const story = storyItem(1, "a ÷ b", ["2", "3/10"], text);
    return { ...story, answer: { parts: [{ name: "answer", kind: "quantity", value: "6 2/3", unit, fractionQuantity: true }] } } as BookItem;
  };
  const codes = (story: BookItem) => auditLevelSix([{ model: { ...model, topicCode: "6-3" }, items: [story], printed: { page: 2, lines: [], equals: [], outlines: [] } }], "CA")
    .hits.filter(hit => hit.code === "story-label-noun").map(hit => hit.detail);
  expect(codes(labelled("Vik has 2 L of punch. How many 3/10 L servings can he pour, including part of a serving?", "portions"))).toEqual([
    "The question counts servings and the answer is labelled portions"]);
  expect(codes(labelled("Vik has 2 L of punch. How many 3/10 L portions can he pour, including part of a portion?", "portions"))).toEqual([]);
  expect(codes(labelled("Nia packs 2 boxes. How many more boxes does she need?", "box"))).toEqual([]);
});

it("flags a printed instruction that refers to missing group directions", () => {
  const placeholder = "Follow the direction for each group.";
  const page: RuleFace = {
    model: { ...model, instruction: placeholder },
    items: [],
    printed: { page: 2, equals: [], outlines: [], lines: [
      { text: placeholder, bounds: [60, 70, 320, 85] },
    ] },
  };
  const audit = () => auditLevelSix([page], "CA").hits.filter(hit => hit.code === "missing-group-directions");
  expect(audit()).toHaveLength(1);
  page.model.instruction = "1–2 find the LCM. 3 fill in the numerators. 4–6 add and simplify.";
  page.printed.lines[0].text = page.model.instruction;
  expect(audit()).toEqual([]);
});

it.each([
  { region: "US", correct: "Modeling at the colorful recreation center helps organize practice.",
    incorrect: "Modelling at the colourful recreation centre helps organise practice.",
    terms: ["Modelling", "colourful", "centre", "organise"] },
  { region: "CA", correct: "Modelling at the colourful recreation centre helps organise practice.",
    incorrect: "Modeling at the colorful recreation center helps organize practice.",
    terms: ["Modeling", "colorful", "center", "organize"] },
] as const)("checks common spelling variants in the $region text layer", ({ region, correct, incorrect, terms }) => {
  const page: RuleFace = {
    model, items: [],
    printed: { page: 2, equals: [], outlines: [], lines: [{ text: correct, bounds: [60, 150, 450, 165] }] },
  };
  const audit = () => auditLevelSix([page], region).hits.filter(hit => hit.code === "regional-spelling");
  expect(audit()).toEqual([]);
  page.printed.lines[0].text = incorrect;
  expect(audit().map(hit => hit.detail.split("”")[0].slice(1))).toEqual(terms);
});

it("checks approved ladder forms on the correct rows and sides", () => {
  const page = (number: number, topicCode: string, ladder: string, items: BookItem[], solution?: string): RuleFace => ({
    model: { ...model, page: number, topicCode }, items, ladder, solution,
    printed: { page: number, equals: [], outlines: [], lines: [] },
  });
  const examples = [
    page(7, "6-1", "Practise converting improper fractions with exact quotients.",
      [{ ...item(1, "15/8 =", "1 7/8"), shape: "frac.to-mixed" }], "13/6 = 2 1/6"),
    page(94, "6-5", "Start with review. Continue adding multiple mixed numbers without regrouping.", [
      { ...item(1, "2 1/6 + 2/3 + 3/4 =", "3 7/12"), rowId: "b-review-1" },
      item(2, "2 1/2 + 3 7/8 + 1/16 =", "6 7/16"),
    ]),
    page(237, "6-12", "Practise across grouped and ungrouped forms.", [
      item(1, "(1/4 + 2/3) × 1/2 ="), item(2, "1/3 × 1/7 + 1/4 ="),
    ]),
    page(255, "6-13", "Practise carrying a product through an inner difference and then an outer difference.", [
      item(1, "3 − (1/2 + (2/3 × 1/5)) ="),
    ]),
    page(374, "6-19", "Start with review of subtracting aligned decimals. Continue multiplying a decimal by a whole number.", [
      { ...item(1, "1.75 + 0.25 ="), rowId: "b-review-1" },
      item(2, "1.7 × 3 ="),
    ]),
    page(390, "6-20", "Start with review of converting terminating fractions through thousandths. Continue using long division.", [
      { ...item(1, "3/5 =", "0.6"), shape: "decimal.from-fraction", rowId: "b-review-1" },
    ]),
  ];
  const hits = auditLevelSix(examples, "CA").hits;
  expect(hits.filter(hit => hit.code === "ladder-step-mismatch").map(({ page, question }) => [page, question]))
    .toEqual([[7, 1], [94, 2], [255, 1], [374, 1], [390, 1]]);
  expect(hits).toContainEqual(expect.objectContaining({ page: 7, code: "solution-exact-quotient" }));
  expect(hits).toContainEqual(expect.objectContaining({ page: 237, code: "missing-ungrouped-practice" }));
});

it("checks prime factors in both given fractions and printed rename targets", () => {
  const page: RuleFace = {
    model, items: [
      item(1, "2/19 = □/38, 1/2 = □/38", "1/17"),
      { ...item(2, "0.83 =", "11/13"), shape: "decimal.to-fraction" },
      item(3, "1/7 = □/70", "2"),
    ],
    solution: "5/13 + 1/9 = 58/117",
    printed: { page: 2, equals: [], outlines: [], lines: [] },
  };
  expect(auditLevelSix([page], "CA").hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ rule: "R3", code: "printed-denominator-prime-factor", question: 1, detail: expect.stringContaining("/19, /38") }),
    expect.objectContaining({ rule: "R3", code: "answer-denominator-prime-factor", question: 1 }),
    expect.objectContaining({ rule: "R3", code: "answer-denominator-prime-factor", question: 2 }),
    expect.objectContaining({ rule: "R3", code: "printed-denominator-cap", question: 3, detail: expect.stringContaining("/70") }),
    expect.objectContaining({ rule: "R3", code: "printed-denominator-prime-factor", detail: expect.stringContaining("/13, /117") }),
    expect.objectContaining({ rule: "R3", code: "printed-denominator-cap", detail: expect.stringContaining("/117") }),
  ]));
});

it("spots shared operands, groups and answers across a sheet and its Solution", () => {
  const sheetId = "l6-t09-s02";
  const front: RuleFace = {
    model: { ...model, sheetId, page: 163, side: "front" },
    items: [item(1, "(1/3 + 1/4) × 3/5 =", "7/20"), item(2, "1/3 + 1/2 × 3/4 =", "17/24")],
    solution: "(1/2 + 1/5) × 2/3 = 7/15",
    printed: { page: 163, equals: [], outlines: [], lines: [] },
  };
  const back: RuleFace = {
    model: { ...front.model, page: 164, side: "back" },
    items: [item(1, "3/4 × 1/3 + 1/2 =", "3/4"), item(2, "(1/4 + 1/3) × 6/7 − 1/6 =", "1/3"),
      item(3, "(1/2 + 1/5) ÷ 2/3 =", "21/20"), item(4, "1/4 + 1/10 =", "7/20")],
    printed: { ...front.printed, page: 164 },
  };
  const hits = auditLevelSix([front, back], "CA").hits;
  expect(hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ page: 164, question: 1, code: "cross-side-operands" }),
    expect.objectContaining({ page: 164, question: 2, code: "cross-side-group" }),
    expect.objectContaining({ page: 164, question: 3, code: "solution-operands" }),
    expect.objectContaining({ page: 164, question: 4, code: "cross-side-answer" }),
  ]));
});

it("checks counting pairs and equal fraction and decimal operands in one exercise", () => {
  const page: RuleFace = {
    model: { ...model, topicCode: "6-15" },
    items: [item(1, "1.08 + 1/4 × 1/3"), item(2, "1.09 − 1/2 × 0.5"),
      item(3, "11/25 ="), item(4, "13/25 =")],
    printed: { page: 2, equals: [], outlines: [], lines: [] },
  };
  expect(auditLevelSix([page], "CA").hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ question: 2, code: "adjacent-decimal-step" }),
    expect.objectContaining({ question: 2, code: "same-value-mixed-notation" }),
    expect.objectContaining({ question: 4, code: "adjacent-numerator-step" }),
  ]));
});

it("detects cancellation by symbolic role and preserves ungrouped adjacent sums", () => {
  const page: RuleFace = {
    model: { ...model, instruction: "Write your answer as a decimal." },
    solution: "2 1/2 − (1/3 ÷ 2/3) = 2",
    items: [
      item(1, "2/5 ÷ 1/4 ÷ 2/5 =", "4"),
      item(2, "5/6 ÷ (5/6 × 2/3) =", "1 1/2"),
      item(3, "3 3/4 − 2/5 − 3/5 =", "2 3/4"),
      item(4, "(3/4 + 3/4) × (1/2 + 1/6) =", "1"),
      item(5, "1/8 + 7/8 + 7/12 =", "1 7/12"),
    ],
    printed: { page: 2, equals: [], outlines: [], lines: [] },
  };
  const hits = auditLevelSix([page], "CA").hits.filter(hit => hit.rule === "R4");
  expect(hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: "division-cancellation", question: 1 }),
    expect.objectContaining({ code: "division-cancellation", question: 2 }),
    expect.objectContaining({ code: "subtrahends-make-whole", question: 3 }),
    expect.objectContaining({ code: "reciprocal-groups", question: 4 }),
    expect.objectContaining({ code: "whole-decimal-answer", question: 4 }),
    expect.objectContaining({ code: "solution-cancellation" }),
  ]));
  expect(hits.filter(hit => hit.question === 5)).toEqual([]);
});

it("bounds Solution denominators by the sheet and matches the operand shape", () => {
  const synthetic: RuleFace = {
    model: { ...model, sheetId: "l6-t09-s01", topicCode: "6-9" },
    solution: "(3/4 + 2/5) × 1/2 = 23/20 × 1/2 = 23/40",
    items: [item(1, "(1 1/3 + 1/2) × 3/4 =", "1 3/8")],
    printed: { page: 2, equals: [], outlines: [], lines: [] },
  };
  expect(auditLevelSix([synthetic], "CA").hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: "solution-denominator-range", detail: expect.stringContaining("24") }),
    expect.objectContaining({ code: "solution-operand-shape" }),
  ]));
});

it("checks measurement denominators and definite references in story questions", () => {
  const story = { ...item(1, "", "5/7"), face: {
    kind: "story" as const, blank: "answer", tokens: [{ kind: "word" as const, pieces: [
      "Rae measures 5/7 m of cord. How long is the extension?",
    ] }],
  } };
  const page: RuleFace = { model, items: [story], printed: { page: 2, equals: [], outlines: [], lines: [] } };
  expect(auditLevelSix([page], "CA").hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: "measurement-denominator", question: 1 }),
    expect.objectContaining({ code: "unintroduced-reference", detail: expect.stringContaining("extension") }),
  ]));
});

it("caps shared story names and settings and finds repeated wording across topics", () => {
  const story = (number: number, text: string): BookItem => ({
    ...item(number, "", "1/2"),
    face: { kind: "story", blank: "answer", tokens: [{ kind: "word", pieces: [text] }] },
  });
  const first: RuleFace = {
    model: { ...model, page: 19, topicCode: "6-1" },
    items: [
      story(1, "Rae has 4 rolls of ribbon at the craft fair. How many rolls does Rae have?"),
      story(2, "Rae buys 6 boxes at the craft fair. How many boxes are there?"),
      story(3, "Rae packs 8 jars at the craft fair. What is the number of jars?"),
      story(4, "Jo measures 7 m of cord at the craft fair. How long is the cord?"),
      story(5, "Kim has 9 rolls of ribbon at the craft fair. How many rolls does Kim have?"),
    ],
    printed: { page: 19, equals: [], outlines: [], lines: [] },
  };
  const second: RuleFace = {
    model: { ...model, page: 39, topicCode: "6-2" },
    items: [story(1, "Dan has a tray of boxes. He also buys rolls of ribbon at the craft fair. How many are there?")],
    printed: { ...first.printed, page: 39 },
  };
  expect(auditLevelSix([first, second], "CA").hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: "topic-story-name-cap", question: 3 }),
    expect.objectContaining({ code: "topic-story-setting-cap", question: 4 }),
    expect.objectContaining({ code: "topic-story-wording-skeleton", question: 5 }),
    expect.objectContaining({ code: "cross-topic-story-six-gram", page: 39 }),
  ]));
});

it("checks cancellation of whole parts and counting decimal answers after conversion", () => {
  const page: RuleFace = {
    model, items: [
      item(1, "2 1/5 + 1/3 − 2 1/4 =", "17/60"),
      { ...item(2, "17/40", "0.425"), shape: "decimal.from-fraction" },
      { ...item(3, "21/40", "0.525"), shape: "decimal.from-fraction" },
      { ...item(4, "13/40", "0.325"), shape: "decimal.from-fraction" },
    ],
    printed: { page: 2, equals: [], outlines: [], lines: [] },
  };
  expect(auditLevelSix([page], "CA").hits).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: "additive-cancellation", question: 1 }),
    expect.objectContaining({ code: "decimal-answer-counting-run", question: 4 }),
  ]));
});

it("checks the written denominator of nested steps independently of the opener answer cap", () => {
  const questions = [
    item(1, "2/3 ÷ (5/9 × (1/18 ÷ 17/18))", "102/5"),
    item(2, "1/2 ÷ (1/12 × (1/12 ÷ 2/3))", "48"),
    item(3, "2/3 ÷ (1/6 × (1/6 ÷ 3/4))", "18"),
  ];
  const page: RuleFace = { model: { ...model, sheetId: "l6-t13-s01" }, items: questions,
    printed: { page: 2, lines: [], equals: [], outlines: [] } };
  const hits = auditLevelSix([page], "CA").hits.filter(hit => hit.code === "intermediate-denominator");
  expect(hits.map(hit => hit.question)).toEqual([1, 2]);
  expect(hits[0].detail).toContain("17");
  expect(hits[0].detail).toContain("153");
  expect(hits[1].detail).toContain("96");
});

it("catches nested additive cancellation and an ungrouped reciprocal product", () => {
  const questions = [
    item(1, "(1/2 + (2/3 - 1/2)) × 1/6"),
    item(2, "8/15 ÷ (1/5 + (14/15 - 1/5))"),
    item(3, "(1 17/20 + (1/2 × 19/20)) - 17/20"),
    item(4, "(1 1/4 + (1/4 × 3/4)) - 1/4"),
    item(5, "2 2/3 × 3/8 - 1/3"),
    item(6, "(1 5/8 - (1/8 + 5/8)) ÷ 3/8"),
  ];
  const page: RuleFace = { model, items: questions, printed: { page: 2, lines: [], equals: [], outlines: [] } };
  const hits = auditLevelSix([page], "CA").hits;
  expect(hits.filter(hit => hit.code === "nested-additive-cancellation").map(hit => hit.question)).toEqual([1, 2, 3, 4]);
  expect(hits.filter(hit => hit.code === "reciprocal-product").map(hit => hit.question)).toEqual([5]);
});

it("checks same-side operand stems, answer repeats and evaluated bracket values", () => {
  const questions = [
    item(1, "3/5 + 3/5 - 2/5", "4/5"),
    item(2, "1/5 + 4/5 - 1/5", "4/5"),
    item(3, "2/3 - 1/3 × 2/3", "4/9"),
    item(4, "1/3 + 1/2 × 1/3", "1/2"),
    item(5, "(1/4 + 1/4) × 1/2", "1/4"),
    item(6, "(1/10 + 2/5) × 1/3", "1/6"),
    item(7, "(1/8 + 3/8) × 3/4", "3/8"),
  ];
  const page: RuleFace = { model, items: questions, printed: { page: 2, lines: [], equals: [], outlines: [] } };
  const hits = auditLevelSix([page], "CA").hits;
  expect(hits.filter(hit => hit.code === "repeated-operand-template").map(hit => hit.question)).toEqual([1, 3, 4]);
  expect(hits.filter(hit => hit.code === "same-side-answer").map(hit => hit.question)).toEqual([2]);
  expect(hits.filter(hit => hit.code === "repeated-bracket-value").map(hit => hit.question)).toEqual([7]);
});

it("checks awkward calculated physical measures without treating a portion count as a measure", () => {
  const story = (n: number, formula: string, operands: string[], value: string, unit: string, prompt: string): BookItem => ({
    ...item(n, ""), face: { kind: "story", tokens: [mathToken(prompt)], blank: "answer" },
    question: { solver: { rational: { formula, operands } } },
    answer: { parts: [{ name: "answer", kind: "fraction", value, unit }] },
  });
  const items = [
    story(1, "a ÷ b", ["3/4", "7"], "3/28", "m", "Dev splits 3/4 m of cord into 7 equal pieces."),
    story(2, "a ÷ b", ["3/4", "7/8"], "6/7", "portions", "Mara has 3/4 L and pours 7/8 L portions."),
    story(3, "a - b × c", ["2 1/2", "3/4", "4/5"], "19/10", "L", "Ramon has 2 1/2 L and uses 3/4 of a 4/5 L bottle."),
    story(4, "a - b × c", ["6 1/2", "7/8", "11/16"], "759/128", "m", "For 6 1/2 m of cord, take away 7/8 of 11/16 m."),
  ];
  const page: RuleFace = { model, items, printed: { page: 2, lines: [], equals: [], outlines: [] } };
  const hits = auditLevelSix([page], "CA").hits;
  expect(hits.filter(hit => hit.code === "calculated-measurement-denominator").map(hit => hit.question)).toEqual([1, 4]);
});

it("checks regional grouping terms in model titles, instructions, Solutions and printed text", () => {
  const page: RuleFace = {
    model: { ...model, topicTitle: "Parentheses before multiplication", instruction: "Add inside the parentheses." },
    items: [], solution: "Check the parentheses.",
    printed: { page: 2, equals: [], outlines: [], lines: [{ text: "Use parentheses.", bounds: [1, 1, 20, 20] }] },
  };
  const hits = (region: "CA" | "US") => auditLevelSix([page], region).hits.filter(hit => hit.code === "regional-grouping-term");
  expect(hits("CA")).toHaveLength(4);
  expect(hits("US")).toEqual([]);
  page.model.topicTitle = "Brackets before multiplication";
  expect(hits("US")).toHaveLength(1);
});

it("allows whole-valued shares when the ladder asks for shares of a whole amount", () => {
  const story: BookItem = {
    ...item(1, "", "36"),
    question: { solver: { rational: { formula: "a - a × b - a × c", operands: ["80", "1/4", "3/10"] } } },
    face: { kind: "story", tokens: [mathToken("A tailor has 80 m of cloth and uses 1/4 for lining and 3/10 for pockets. What is left?")], blank: "answer" },
  };
  const page: RuleFace = { model: { ...model, topicCode: "6-17" }, items: [story],
    printed: { page: 2, lines: [], equals: [], outlines: [] } };
  const hasWholeStep = () => auditLevelSix([page], "CA").hits.some(hit => hit.code === "whole-story-substep");
  expect(hasWholeStep()).toBe(false);
  page.model.topicCode = "6-13";
  expect(hasWholeStep()).toBe(true);
});

it("requires a matching Solution on the first practice page for each grouped division form", () => {
  const example: Region = { id: "solution", role: "example", rect: { x: 55, y: 80, w: 480, h: 65 },
    item: null, part: null, ink: [] };
  const face = (page: number, expressions: string[], solution?: string): RuleFace => ({
    model: { ...model, page, sheetId: `sheet-${Math.ceil(page / 2)}`, side: page % 2 ? "front" : "back",
      topicCode: "6-7", regions: solution ? [example] : [] },
    ladder: "Practise with brackets.",
    items: expressions.map((expression, i) => item(i + 1, expression)),
    solution,
    printed: { page, lines: [], equals: [], outlines: [] },
  });
  const difference = "3/7 ÷ (2 - 1/4) = 3/7 ÷ 1 3/4 = 12/49";
  const sum = "(1/4 + 1/6) ÷ 5/9 = 5/12 ÷ 5/9 = 3/4";
  const first = face(129, ["(1/2 - 3/10) × 3/5", "5/6 ÷ (1 - 1/3)"]);
  const repeat = face(130, ["1/14 ÷ (2 - 6/7)"], difference);
  const next = face(131, ["(1/2 + 3/8) ÷ 1/2"], difference);
  const missing = () => auditLevelSix([first, repeat, next], "CA").hits
    .filter(hit => hit.code === "first-skill-without-solution")
    .map(hit => [hit.page, hit.question]);
  expect(missing()).toEqual([[129, 2], [131, 1]]);
  first.solution = difference;
  first.model.regions = [example];
  repeat.solution = undefined;
  repeat.model.regions = [];
  next.solution = sum;
  expect(missing()).toEqual([]);
});
