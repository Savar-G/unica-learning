import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { FieldReader } from "../bank/fields";
import { validateSnapshot } from "../bank/snapshot";
import { buildBook, planBook, wholeBook, wholeBookFindings } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { freezeContent } from "../build/freeze-bank";
import { storyAnswerProblem } from "../checks/story-answers";
import { tokenText } from "../contract";
import invented from "../fixtures/snapshot-invented-topic.json";
import { RATIONAL_STORY_SEVEN_TEMPLATE, RATIONAL_STORY_TEMPLATE, rationalStoryAnswerWidth } from "../layout/rational-story-place";
import { openRenderer } from "../render/typst";
import { fakeRenderer } from "../testing/fake-renderer";
import { skipTypstTests, testAssets } from "../testing/typst";
import { readStoryBank } from "./bank";
import { fill } from "./fill";
import { hasStoryMultiplicationOrDivision } from "./fraction-story";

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
const sameAnswers = (id: string, source: (typeof questions)[number], operands: string[]) =>
  ({ ...source, id, solver: { rational: { ...source.solver.rational, operands } } });
const backQuestions = [
  sameAnswers("share-cider", questions[0], ["5", "1", "3"]),
  sameAnswers("fill-pail", questions[1], ["0.35", "0.4", "3"]),
  sameAnswers("use-and-split", questions[2], ["9", "1/4", "3"]),
];
const spare = sameAnswers("share-broth", questions[0], ["7 1/2", "1/2", "2"]);
const side = (id: string, listed: readonly { id: string }[]) => ({
  template: "book-fraction-stories-1x3", instruction: "Read each story and show your working.",
  rows: [{ id, shape: "story", items: 3, limits: { questions: listed.map(q => q.id) } }],
});
const snapshot = {
  format: 1, id: "rational-practice", level: { id: "test-level-six", name: "6", contentRules: "source-content-v1" },
  topics: [{ id: "rational-topic", code: "6-18", title: "Exact quantities", sheets: ["rational-sheet"] }],
  sheets: [{ id: "rational-sheet", firstPage: 1, front: side("front-stories", [questions[0], questions[1], spare, questions[2]]), back: side("back-stories", backQuestions) }],
  defaultRegion: invented.defaultRegion, regionPacks: invented.regionPacks, questions: [...questions, ...backQuestions, spare],
  scenarios: invented.scenarios.filter(scenario => scenario.kind === "pour").map(scenario => ({ ...scenario, quantityLimits: {} })),
};
const practice = {
  bookId: "rational-book", childId: "test-child",
  sheets: [{ sheetId: "rational-sheet", attempt: 1, qr: { front: "front", back: "back" } }],
};

describe("Level 5 rational story count in a whole book", () => {
  it.each([3, 2])("checks a side with %i stories against the three-item reference", async count => {
    const stories = Array.from({ length: 12 }, (_, i) => ({
      ...questions[0], id: `test-sum-${i + 1}`,
      solver: { rational: { formula: "a + b", operands: [`${i + 1} 1/2`, "3/4"], answer: "fraction" } },
      phrasings: [
        phrasing("start", "A jug contains [a] litres. Add [b] litres. How much is in the jug?"),
        phrasing("add", "Pour [b] litres into a jug holding [a] litres. How much is there now?"),
      ],
    }));
    const storySide = (id: string, offset: number, items: number) => {
      const draft = side(id, stories.slice(offset, offset + items));
      return { ...draft, template: RATIONAL_STORY_SEVEN_TEMPLATE, rows: [{ ...draft.rows[0], items }] };
    };
    const ids = ["test-story-sheet-a", "test-story-sheet-b"];
    const draft = { ...snapshot, level: { ...snapshot.level, id: "test-level-five", name: "5" }, questions: stories,
      topics: snapshot.topics.map(topic => ({ ...topic, code: "5-9", sheets: ids })),
      sheets: ids.map((id, i) => ({ id, firstPage: 161 + i * 2,
        front: storySide("front-stories", i * 6, i === 0 ? count : 3), back: storySide("back-stories", i * 6 + 3, 3) })),
    };
    const sheets = ids.map((sheetId, i) => ({ sheetId, attempt: 1, startsDay: i === 0, qr: { front: `${sheetId}-a`, back: `${sheetId}-b` } }));
    const input = { snapshot: draft, book: { ...practice, pageLayout: "level-5-compact", sheets } };
    const plan = planBook(input);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.pages).toHaveLength(4);
    const findings = wholeBookFindings(plan, 4);
    if (count === 3) expect(findings).toEqual([]);
    else {
      expect(findings).toEqual([expect.objectContaining({
        sheet: ids[0], rule: "page-rule", message: "the page has 2 items and needs 3 to match reference page 181",
      })]);
      expect(await buildBook(input, fakeRenderer(), wholeBook(4))).toMatchObject({ status: "failed", findings });
    }
  });
});

describe("Level 5 story answer denominator", () => {
  it.each([
    ["a ÷ b", ["1/12", "5 1/12"], "fraction", "1/61", 61],
    ["a ÷ b", ["1/12", "5"], "fraction", "1/60", null],
    ["a × b", ["1/12", "1/12"], "fraction", "1/144", 144],
    ["a × b", ["0.1", "0.1"], "decimal", "0.01", 100],
    ["a × b", ["0.1", "0.2"], "decimal", "0.02", null],
    ["a + (b ÷ c)", ["0.01", "0.04", "2"], "decimal", "0.03", 100],
    ["a + b", ["0.01", "0.02"], "decimal", "0.03", null],
    ["a - b", ["0.04", "0.01"], "decimal", "0.03", null],
  ])("checks the final answer of %s with operands %j", (formula, operands, answer, expected, over) => {
    const question = {
      ...questions[0],
      id: "story-denominator",
      solver: { rational: { formula, operands, answer } },
      phrasings: ["start", "share"].map(id => phrasing(id, `Use the amounts ${operands.map((_, i) => `[${"abcd"[i]}]`).join(" and ")} to find the result.`)),
    };
    const fixedSide = (rowId: string, questionId: string) => ({
      ...side(rowId, [{ id: questionId }]),
      rows: [{ id: rowId, shape: "story", items: 1, limits: { questions: [questionId] } }],
      setQuestions: [{ rowId, question: { question: questionId, phrasing: "start", slots: [] } }],
    });
    const draft = {
      ...snapshot,
      level: { ...snapshot.level, id: "test-level-five", name: "5" },
      topics: snapshot.topics.map(topic => ({ ...topic, code: "5-18" })),
      sheets: snapshot.sheets.map(sheet => ({ ...sheet, front: fixedSide("front-story", question.id), back: fixedSide("back-story", backQuestions[0].id) })),
      questions: [question, backQuestions[0]],
    };
    const plan = planBook({ snapshot: draft, book: practice });
    if (over !== null) {
      const problem = expect.stringContaining(`has a simplified answer denominator of ${over}, above the Level 5 multiplication and division limit of 60`);
      expect(plan).toMatchObject({ ok: false, problems: [problem] });
      expect(freezeContent(draft).problems).toEqual([problem]);
      const replay = planBook({ snapshot: draft, book: { ...practice, contentRules: "source-content-v1" } }, undefined, undefined, { sealedProofSides: true });
      if (!replay.ok) throw new Error(replay.problems.join("\n"));
      expect(replay.items[0].answer.parts[0].value).toBe(expected);
    } else {
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      expect(plan.items[0].answer.parts[0].value).toBe(expected);
      expect(freezeContent(draft).problems).toEqual([]);
    }
  });

  it("walks nested operations in the typed slot solver", () => {
    const left = { slot: "total" };
    const right = { slot: "each" };
    expect(hasStoryMultiplicationOrDivision({ op: "+", left, right: { op: "-", left, right } })).toBe(false);
    expect(hasStoryMultiplicationOrDivision({ op: "+", left, right: { op: "×", left, right } })).toBe(true);
    expect(hasStoryMultiplicationOrDivision({ op: "-", left: { op: "÷", left, right }, right })).toBe(true);
  });
});

describe("fixed rational stories", () => {
  it.each([
    ["CA", "square metre", "square metres"],
    ["US", "square meter", "square meters"],
    ["CA", "sq m", "sq m"],
    ["US", "sq m", "sq m"],
  ])("encodes an area story for %s with %s", (region, one, many) => {
    const area = {
      ...questions[0],
      id: "tile-area",
      unit: "[unit.area]",
      solver: { rational: { formula: "a - b", operands: ["3", "1"], answer: "fraction" } },
      phrasings: ["measure", "cover"].map(id => ({ id, tokens: [
        { word: "A" }, { word: "panel" }, { word: "covers" }, { math: "[a]" }, { word: "[units.area]." },
        { word: "Remove" }, { math: "[b]" }, { word: "[unit.area]." },
        { word: "How" }, { word: "much" }, { word: "remains?" },
      ] })),
    };
    const draft = {
      ...snapshot,
      questions: [area, ...snapshot.questions],
      regionPacks: snapshot.regionPacks.map(pack => ({
        ...pack,
        units: { ...pack.units, area: pack.id === region ? { one, many } : { one: "sq m", many: "sq m" } },
      })),
      sheets: snapshot.sheets.map(sheet => ({ ...sheet, front: side("front-stories", [area, questions[1], spare, questions[2]]) })),
    };
    const reader = new FieldReader();
    const bank = readStoryBank(reader, draft);
    expect(reader.problems).toEqual([]);
    if (!bank) throw new Error("Missing story bank");
    const filled = fill(bank.questions.get(area.id)!, {}, bank.scenarios[0], bank.packs.get(region)!, 0);
    if (!filled.ok) throw new Error(filled.problem);
    const prompt = filled.tokens.map(tokenText).join(" ");
    expect(prompt).toContain(`${many}. Remove 1 ${one}.`);
    expect(filled.unit).toBe(many);
    if (region === "US") expect(JSON.stringify(filled)).not.toMatch(/metres?/i);

    const plan = planBook({ snapshot: draft, book: { ...practice, region } });
    if (one !== "sq m") {
      expect(plan).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining(`the unit "${many}", which is too wide`)]) });
      return;
    }
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const item = plan.items.find(item => item.side === "front" && item.number === 1)!;
    expect(item.face.kind).toBe("story");
    if (item.face.kind !== "story") throw new Error("Missing area story");
    const printed = item.face.tokens.map(tokenText).join(" ");
    expect(printed).toContain(`${many}. Remove 1 ${one}.`);
    const [key] = item.answer.parts;
    expect(key).toMatchObject({ value: "2", unit: many });
    expect(matchAnswer(`2 ${many}`, key)?.result).toBe("right");
    if (region === "US") expect(JSON.stringify([printed, key])).not.toMatch(/metres?/i);
  });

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
