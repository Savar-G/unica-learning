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
  tokens: text.split(" ").map(word => word.startsWith("[") ? { math: word } : { word }),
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

  it("prints a mixed quantity and admits the equivalent exact decimal when requested", () => {
    const draft = structuredClone(snapshot);
    draft.questions[2].solver.rational.answer = "fraction-or-decimal";
    draft.questions[2].solver.rational.operands = ["12", "1/4", "2"];
    const plan = planBook({ snapshot: draft, book: practice });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const mixed = plan.items.filter(item => item.answer.parts[0].decimalEquivalent);
    expect(mixed).toHaveLength(2);
    for (const item of mixed) {
      const regions = plan.pages.find(page => page.side === item.side)!.regions.filter(region => region.item === item.id);
      const [part] = item.answer.parts;
      expect(part).toMatchObject({ value: "4 1/2", unit: "litres", fractionQuantity: true, decimalEquivalent: true });
      expect(storyAnswerProblem(item, regions)).toBeNull();
      for (const answer of ["4 1/2", "9/2", "4.5"]) expect(matchAnswer(answer, part)?.result).toBe("right");
      expect(matchAnswer("4.05", part)?.result).toBe("wrong");
    }
  });

  it("reads a whole operand in a hyphenated quantity from the printed story", () => {
    const draft = structuredClone(snapshot);
    draft.questions[2].phrasings[0].tokens = [
      { word: "Use" }, { math: "[b]" }, { word: "of" }, { word: "a" }, { word: "[a]-litre" },
      { word: "jug." }, { word: "Share" }, { word: "the" }, { word: "rest" }, { word: "among" },
      { math: "[c]" }, { word: "pitchers." }, { word: "How" }, { word: "much" }, { word: "goes" },
      { word: "in" }, { word: "each?" },
    ];
    draft.questions[2].phrasings[1].tokens = structuredClone(draft.questions[2].phrasings[0].tokens);
    const checked = validateSnapshot(draft);
    if (!checked.ok) throw new Error(checked.problems.join("\n"));
    const plan = planBook({ snapshot: draft, book: practice });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const picked = plan.items.filter(item => item.answer.parts[0].value === "2 1/4");
    expect(picked).toHaveLength(2);
    for (const item of picked) {
      const regions = plan.pages.find(page => page.side === item.side)!.regions.filter(region => region.item === item.id);
      expect(storyAnswerProblem(item, regions)).toBeNull();
    }
    draft.questions[2].solver.rational.operands[0] = "6 1/2";
    const malformed = validateSnapshot(draft);
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.problems.join("\n")).toContain("must be its own math token or a whole number before a hyphen");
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
