import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { validateSnapshot } from "../bank/snapshot";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { storyAnswerProblem } from "../checks/story-answers";
import invented from "../fixtures/snapshot-invented-topic.json";
import { RATIONAL_STORY_TEMPLATE, rationalStoryAnswerWidth } from "../layout/rational-story-place";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";

const phrasing = (id: string, text: string) => ({
  id,
  tokens: text.split(" ").map(word => (word.startsWith("[") || word.startsWith("$[")) ? { math: word } : { word }),
});
const questions = [
  {
    id: "share-juice", scenarioKind: "pour", unit: "[unit.volume]", difficulty: 1, slots: {},
    solver: { rational: { formula: "(a - b) ÷ c", operands: ["4 1/2", "1/2", "3"], answer: "fraction" } },
    phrasings: [
      phrasing("start", "Start with [a] litres. Use [b] litres. Share the rest into [c] jugs. How many litres are in each?"),
      phrasing("share", "Fill [c] equal jugs. Start with [a] litres and use [b] litres first. How much goes in each?"),
    ],
  },
  {
    id: "fill-jug", scenarioKind: "pour", unit: "[unit.volume]", difficulty: 1, slots: {},
    solver: { rational: { formula: "a + b × c", operands: ["0.75", "0.2", "4"], answer: "decimal" } },
    phrasings: [
      phrasing("start", "A jug holds [a] litres now. Add [b] litres from each of [c] cups. How many litres are in the jug?"),
      phrasing("pour", "There are [c] cups. Each holds [b] litres. Pour them into a jug holding [a] litres. How much is there now?"),
    ],
  },
  {
    id: "use-and-share", scenarioKind: "pour", unit: "[unit.volume]", difficulty: 1, slots: {},
    solver: { rational: { formula: "(a - a × b) ÷ c", operands: ["6", "1/4", "2"], answer: "fraction" } },
    phrasings: [
      phrasing("start", "Take [a] litres of water. Use [b] of it. Share the remainder across [c] pitchers. How much goes in each?"),
      phrasing("share", "Share between [c] pitchers. Start with [a] litres and use [b] of it first. How much goes in each?"),
    ],
  },
];
const side = (id: string) => ({
  template: "book-fraction-stories-1x3", instruction: "Read each story and show your working.",
  rows: [{ id, shape: "story", items: 3, limits: { questions: questions.map(q => q.id) } }],
});
const snapshot = {
  format: 1, id: "rational-practice", level: { id: "test-level-six", name: "6" },
  topics: [{ id: "rational-topic", code: "6-18", title: "Exact quantities", sheets: ["rational-sheet"] }],
  sheets: [{ id: "rational-sheet", firstPage: 1, front: side("front-stories"), back: side("back-stories") }],
  defaultRegion: invented.defaultRegion, regionPacks: invented.regionPacks, questions,
  scenarios: invented.scenarios.filter(scenario => scenario.kind === "pour").map(scenario => ({ ...scenario, quantityLimits: {} })),
};
const practice = {
  bookId: "rational-book", childId: "test-child",
  sheets: [{ sheetId: "rational-sheet", attempt: 1, qr: { front: "front", back: "back" } }],
};

describe("fixed rational stories", () => {
  it("checks fraction, repeating operand and decimal stories from the printed tokens and marks exact quantities", () => {
    const plan = planBook({ snapshot, book: practice });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.items.map(item => item.answer.parts[0].value).sort()).toEqual(["1 1/3", "1 1/3", "1.55", "1.55", "2 1/4", "2 1/4"]);
    for (const item of plan.items) {
      const regions = plan.pages.find(page => page.side === item.side)?.regions.filter(region => region.item === item.id) ?? [];
      expect(storyAnswerProblem(item, regions)).toBeNull();
      const [part] = item.answer.parts;
      const exact = part.decimalQuantity ? "1.550" : part.value === "1 1/3" ? "4/3" : "9/4";
      expect(matchAnswer(exact + " litres", part)?.result).toBe("right");
      expect(matchAnswer(exact + " cups", part)).toBeNull();
      expect(matchAnswer("2.5 litres", part)?.result ?? "wrong").toBe("wrong");
      const changed = structuredClone(regions);
      const flow = changed.flatMap(region => region.ink).find(ink => ink.kind === "flow");
      if (!flow) throw new Error("Missing story flow");
      const index = flow.tokens.findIndex(token => token.kind === "math");
      flow.tokens[index] = { kind: "math", pieces: ["99"] };
      expect(storyAnswerProblem(item, changed)).toMatch(/printed on the page disagree/);
    }
  });

  it("reads a signed change and distinguishes a reversed sign from an equivalent fraction", () => {
    const draft = structuredClone(snapshot);
    draft.questions[0].solver.rational = { formula: "a + b", operands: ["-1/2", "-3/4"], answer: "signed-fraction" };
    draft.questions[0].phrasings = [
      phrasing("start", "The level changes by [a] litres and then by [b] litres. What is the net change?"),
      phrasing("share", "Combine the changes of [a] litres and [b] litres. What is the total change?"),
    ];
    const plan = planBook({ snapshot: draft, book: practice });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const items = plan.items.filter(item => item.answer.parts[0].value === "-1 1/4");
    expect(items).toHaveLength(2);
    for (const item of items) {
      const [part] = item.answer.parts;
      expect(part.value).toBe("-1 1/4");
      expect(matchAnswer("-5/4 litres", part)?.result).toBe("right");
      expect(matchAnswer("5/4 litres", part)?.result).toBe("wrong");
    }
  });

  it("reads a decrease from the printed verb and an unsigned magnitude", () => {
    const draft = structuredClone(snapshot);
    draft.questions[0].solver.rational = { formula: "a + b", operands: ["-2", "-3"], answer: "signed-fraction" };
    draft.questions[0].phrasings = [
      phrasing("start", "A reservoir is at [a] m and falls [magnitude-b] m. What is the new height?"),
      phrasing("share", "The height is [a] m. It falls [magnitude-b] m. What is the new height?"),
    ];
    const plan = planBook({ snapshot: draft, book: practice });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const item = plan.items.find(item => item.answer.parts[0].value === "-5")!;
    const regions = plan.pages.find(page => page.side === item.side)!.regions.filter(region => region.item === item.id);
    expect(storyAnswerProblem(item, regions)).toBeNull();
    const changed = structuredClone(regions);
    const flow = changed.flatMap(region => region.ink).find(ink => ink.kind === "flow")!;
    const index = flow.tokens.findIndex(token => token.pieces.join("") === "falls");
    expect(flow.tokens[index + 1].pieces).toEqual(["3"]);
    flow.tokens[index] = { kind: "word", pieces: ["rises"] };
    expect(storyAnswerProblem(item, changed)).toMatch(/printed on the page disagree/);
    draft.questions[0].phrasings[0] = phrasing("start", "A reservoir is at [a] m and rises [magnitude-b] m. What is the new height?");
    const invalid = validateSnapshot(draft);
    expect(invalid.ok ? [] : invalid.problems).toEqual(expect.arrayContaining([expect.stringContaining("preceding decrease verb")]));
  });

  it("round trips a dollar price in a signed story with operands in prose order", () => {
    const draft = structuredClone(snapshot);
    draft.questions[0].unit = "[unit]";
    for (const scenario of draft.scenarios) scenario.unit = { one: "dollar", many: "dollars" };
    draft.questions[0].solver.rational = { formula: "a × b", operands: ["2.50", "-3"], answer: "signed-fraction" };
    draft.questions[0].phrasings = [
      phrasing("start", "A shop refunds [magnitude-b] passes that cost $[a] each. Find the signed change in sales."),
      phrasing("share", "A shop refunds [magnitude-b] passes priced at $[a] each. Find the signed change in sales."),
    ];
    const plan = planBook({ snapshot: draft, book: practice });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const item = plan.items.find(item => item.answer.parts[0].value === "-7 1/2")!;
    const [part] = item.answer.parts;
    expect(matchAnswer("−7 1/2 dollars", part)?.result).toBe("right");
    expect(matchAnswer("7 1/2 dollars", part)?.result).toBe("wrong");
    const regions = plan.pages.find(page => page.side === item.side)!.regions.filter(region => region.item === item.id);
    expect(storyAnswerProblem(item, regions)).toBeNull();
    const changed = structuredClone(regions);
    const flow = changed.flatMap(region => region.ink).find(ink => ink.kind === "flow")!;
    const index = flow.tokens.findIndex(token => token.pieces.join("") === "$2.50");
    expect(index).toBeGreaterThan(-1);
    flow.tokens[index] = { kind: "math", pieces: ["2.50"] };
    expect(storyAnswerProblem(item, changed)).toMatch(/dollar sign printed on the page/);
    flow.tokens[index] = { kind: "math", pieces: ["$2.51"] };
    expect(storyAnswerProblem(item, changed)).toMatch(/operands printed on the page disagree/);
  });

  it("admits wide signed operands and marks a positive result with an explicit plus", () => {
    const draft = structuredClone(snapshot);
    draft.questions[0].solver.rational = {
      formula: "a + b - c", operands: ["-5/4", "123", "120.375"], answer: "signed-fraction",
    };
    draft.questions[0].phrasings = [
      phrasing("start", "Combine changes of [a] litres and [b] litres. Remove [c] litres. Find the net change."),
      phrasing("share", "Find the total of [a] litres and [b] litres, less [c] litres."),
    ];
    const plan = planBook({ snapshot: draft, book: practice });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const part = plan.items.find(item => item.answer.parts[0].value === "1 3/8")?.answer.parts[0];
    if (!part) throw new Error("Missing the signed story answer");
    expect(matchAnswer("+1 3/8 litres", part)?.result).toBe("right");
    expect(matchAnswer("-1 3/8 litres", part)?.result).toBe("wrong");
  });

  it("prints an explicit plus on a signed rise, solves with the plain value and marks the sign", () => {
    const draft = structuredClone(snapshot);
    draft.questions[0].solver.rational = { formula: "a ÷ b × c", operands: ["+20", "5", "2"], answer: "signed-fraction" };
    draft.questions[0].phrasings = [
      phrasing("start", "A balloon's height changes by [a] m over [b] minutes at a steady rate. Find the signed change in [c] minutes."),
      phrasing("share", "Over [b] minutes the height changes by [a] m at a steady rate. Find the signed change in [c] minutes."),
    ];
    const plan = planBook({ snapshot: draft, book: practice });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const items = plan.items.filter(item => item.answer.parts[0].value === "8");
    expect(items).toHaveLength(2);
    for (const item of items) {
      const regions = plan.pages.find(page => page.side === item.side)!.regions.filter(region => region.item === item.id);
      expect(storyAnswerProblem(item, regions)).toBeNull();
      const flow = structuredClone(regions).flatMap(region => region.ink).find(ink => ink.kind === "flow")!;
      expect(flow.tokens.some(token => token.pieces.join("") === "+20")).toBe(true);
      const [part] = item.answer.parts;
      for (const right of ["8", "+8", "8 litres", "+8 litres"]) expect(matchAnswer(right, part)?.result).toBe("right");
      for (const wrong of ["-8", "−8", "9", "4"]) expect(matchAnswer(wrong, part)?.result).toBe("wrong");
      const unsigned = structuredClone(regions);
      const ink = unsigned.flatMap(region => region.ink).find(ink => ink.kind === "flow")!;
      const index = ink.tokens.findIndex(token => token.pieces.join("") === "+20");
      ink.tokens[index] = { kind: "math", pieces: ["20"] };
      expect(storyAnswerProblem(item, unsigned)).toMatch(/printed on the page disagree/);
    }
    const unsignedAnswer = structuredClone(draft);
    unsignedAnswer.questions[0].solver.rational.answer = "fraction";
    expect(validateSnapshot(unsignedAnswer).ok).toBe(false);
  });

  it("rejects a missing operand or a nonterminating decimal key during admission", () => {
    const draft = structuredClone(snapshot);
    draft.questions[0].phrasings[0].tokens.splice(2, 1);
    draft.questions[2].solver.rational.answer = "decimal";
    draft.questions[2].solver.rational.operands[2] = "7";
    const checked = validateSnapshot(draft);
    if (checked.ok) throw new Error("Invalid exact story was admitted");
    expect(checked.problems).toEqual(expect.arrayContaining([
      expect.stringContaining('the slot "a" must be printed one time'),
      expect.stringContaining("the formula must give an exact nonnegative answer in the chosen format"),
    ]));
  });

  it("refuses adjacent operands and fixed quantities with the wrong unit form", () => {
    const draft = structuredClone(snapshot);
    draft.questions[0].solver.rational = { formula: "ab", operands: ["2", "3"], answer: "fraction" };
    draft.questions[1].solver.rational.operands[0] = "1.0";
    const tokens = draft.questions[1].phrasings[0].tokens;
    const quantity = tokens.findIndex(token => token.math === "[a]");
    tokens[quantity + 1] = { word: "[units.volume]" };
    const checked = validateSnapshot(draft);
    if (checked.ok) throw new Error("Invalid exact story was admitted");
    expect(checked.problems).toEqual(expect.arrayContaining([
      expect.stringContaining('Question "share-juice", solver: a fixed rational story needs a formula'),
      expect.stringContaining("the operand [a] is 1 and the word after it is plural, [units.volume]"),
    ]));
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1" || Boolean(process.env.CI)))("draws and checks finished three-story pages", async () => {
    const draft = structuredClone(snapshot);
    for (const pack of draft.regionPacks) pack.units.volume = { one: "L", many: "L" };
    draft.questions[2].solver.rational.operands = ["11", "13/50", "3"];
    draft.sheets[0].front.template = RATIONAL_STORY_TEMPLATE;
    draft.sheets[0].back.template = RATIONAL_STORY_TEMPLATE;
    const plan = planBook({ snapshot: draft, book: practice });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.items.some(item => item.answer.parts[0].value === "2 107/150")).toBe(true);
    const firstAnswer = plan.pages[0].regions.find(region => region.role === "answer");
    expect(firstAnswer?.rect.w).toBeCloseTo(rationalStoryAnswerWidth(RATIONAL_STORY_TEMPLATE), 5);
    const report = await checkBank(draft, await openRenderer(testAssets()), { seeds: 1, requireFullPage: true });
    expect(report.problems).toEqual([]);
    expect(report.coverageFindings).toEqual([]);
    expect(report.checked.pages).toBeGreaterThan(0);
  }, 30_000);
});
