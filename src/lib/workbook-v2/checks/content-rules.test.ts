import { describe, expect, it } from "vitest";
import type { SnapshotSheet, SnapshotSide } from "../bank/snapshot";
import { planBook } from "../build/build-book";
import { faceTokenText, MIXED_REWRITE_TEMPLATE, PAPER, wordToken, type BookItem, type Face, type PageModel } from "../contract";
import { authoredExampleKeys } from "../build/content-examples";
import { lcmPair } from "../shapes/lcm-pair";
import { TEMPLATES } from "../layout/templates";
import { requiredSolutions, solutionCoverageProblems } from "./solution-coverage";
import type { PlannedSheet } from "../layout/build-pages";
import { PRINTED_ROLES } from "../type-roles";
import { solutionProblem, solutionTransitionProblem } from "./solution-rules";
import { formsForQuestion } from "./solution-forms";
import { expressionFace } from "../shapes/fraction";
import { contentProblems, exerciseDenominator, exerciseProblem, identityExerciseProblem, linkedRewriteProblems, printedExerciseKey, printedExerciseKeys, WORKBOOK_CONTENT_RULES } from "./content-rules";
import { commonDenominatorLimit } from "./common-denominator";
import { levelFiveDenominatorCap } from "./level-five-denominators";
import { solutionOverlapProblems } from "./solution-operands";
import { bracketSolution } from "../build/division-solution";
import { exampleInk } from "../layout/example";
import { fractionAdditionMethod } from "../build/fraction-story-method";
import { workedStory } from "../build/required-examples";
import { wordExpression } from "../shapes/word-expression";
import { wordOneEquation } from "../shapes/word-one-equation";

const side = (instruction = "Calculate. Write your answer.", id = "book-lcm-1x8") => ({ instruction, template: TEMPLATES.get(id)!, rows: [] });
const sheet = (code: string, firstPage: number, instruction?: string): SnapshotSheet =>
  ({ id: "practice", topic: { id: "practice-topic", code, title: "Practice" }, firstPage, front: side(instruction), back: side(instruction) });

describe("workbook content rules", () => {
  it.each([
    ["5-4", 61, "frac.add", "1/3 + 1/6", "1/3 + 1/7", "related"],
    ["5-7", 121, "frac.add", "1/3 + 1/4", "1/3 + 1/6", "coprime"],
    ["5-8", 141, "frac.add", "1 1/3 + 2 1/4", "1 2/3 + 2 3/4", "without a carry"],
    ["5-9", 161, "frac.add", "1 2/3 + 2 1/3", "1 1/3 + 2 1/4", "with a carry"],
    ["5-11", 201, "frac.sub", "2 2/3 − 1 1/3", "2 1/3 − 1 2/3", "without borrowing"],
    ["5-16", 301, "frac.mul", "2 × 1/7", "1/2 × 1/7", "whole-number factor"],
  ])("enforces the %s skill", (code, page, shape, good, bad, issue) => {
    const source = sheet(code, page);
    expect(exerciseProblem(source, source.front, shape, expressionFace(good))).toBeNull();
    expect(exerciseProblem(source, source.front, shape, expressionFace(bad))).toContain(issue);
  });

  it("uses distinct source ceilings for LCM, rewrites and sums without banning coprime pairs", () => {
    expect(levelFiveDenominatorCap("5-5", 81, "lcm.pair")).toBeLessThan(levelFiveDenominatorCap("5-5", 89, "lcm.pair")!);
    const source = sheet("5-5", 93);
    expect(exerciseProblem(source, source.front, "frac.add", expressionFace("1/6 + 1/8"))).toBeNull();
    expect(exerciseProblem(source, source.front, "frac.add", expressionFace("1/15 + 1/19"))).toContain("source sheet caps it at 15");
    expect(exerciseProblem(source, source.front, "frac.add", expressionFace("1/11 + 1/13"))).toContain("143");
    expect(exerciseProblem(source, source.front, "frac.add", expressionFace("1/3 + 1/7"))).toBeNull();
    expect(exerciseProblem(source, source.front, "frac.add", expressionFace("1/6 + 3/14"))).toBeNull();
    expect(exerciseDenominator(expressionFace("LCM(8, 10)"))).toBe(40);
    const rewrite = { kind: "equation" as const, tokens: [{ text: "1/13 =" }, { blank: "blank-1" }, { text: "/351" }] };
    const rewrites = sheet("5-5", 91);
    expect(exerciseProblem(rewrites, rewrites.front, "frac.rewrite", rewrite)).toContain("42");
  });

  it("keeps the LCM shown in worked solutions inside the same bank limit as practice", () => {
    const read = lcmPair.readLimits({ numbers: { min: 2, max: 20 }, form: "any", multiple: { min: 4, max: 36 } });
    if (!read.ok) throw new Error(read.problem);
    const values = lcmPair.list!(read.limits).map(question => Number(lcmPair.answer(question).parts[0].value));
    expect(Math.max(...values)).toBe(36);
    expect(values).not.toContain(80);
  });

  it("refuses a conversion nobody asks for and accepts an explicit mixed-number instruction", () => {
    const lone = expressionFace("2 3/7");
    const source = sheet("5-15", 285);
    expect(exerciseProblem(source, source.front, "frac.to-improper", lone)).toContain("instruction");
    expect(exerciseProblem(source, side("Write each mixed number as an improper fraction."), "frac.to-improper", lone)).toBeNull();
  });

  it("catches the one-box addition with a two-rewrite instruction", () => {
    const source = sheet("5-5", 93, "Rewrite both fractions with the same bottom number, then add.");
    expect(exerciseProblem(source, source.back, "frac.add", expressionFace("1/3 + 1/4"))).toContain("numerator boxes");
  });

  it.each(["1 × 2/3", "3/11 × 1", "7 1/14 × 1", "1/2 ÷ 2/4"])("refuses a trivial exercise %s", text => {
    const source = sheet("5-17", 321);
    expect(exerciseProblem(source, source.front, "frac.div", expressionFace(text))).toContain("trivial");
  });

  const item = (exercise: string, number: number, shape = "frac.add"): BookItem =>
    ({ face: expressionFace(exercise), side: "front", shape, number }) as BookItem;

  it("catches equivalent prompts within a sheet and across sheets", () => {
    const prior = printedExerciseKey(expressionFace("LCM(6,4)"), "lcm.pair", {});
    const items = [item("1/4 + 1/3", 1), item("1/3 + 1/4", 2, "frac.add-guided"), item("LCM(4, 6)", 3, "lcm.pair")];
    expect(contentProblems(sheet("5-5", 93), items, new Set([prior])).filter(problem => problem.includes("repeats"))).toHaveLength(2);
  });

  it("distinguishes fields faces by their printed labels and rejects repeated labels", () => {
    const fields = (number: number, labels: string[]): BookItem => ({
      ...item("", number, "linked-calculation"),
      face: {
        kind: "fields",
        prompt: "Compare the two calculations.",
        rows: labels.map((label, index) => ({ label, blank: `answer-${number}-${index}` })),
      },
    });
    const source = sheet("7-2", 21);
    const first = fields(1, ["6 + 3 × 2", "(6 + 3) × 2"]);
    const different = fields(2, ["6 + 3 × 2", "(8 + 3) × 2"]);
    const repeated = fields(3, ["6 + 3 × 2", "(6 + 3) × 2"]);
    const seen = new Set(printedExerciseKeys(first.face, first.shape, first.question));

    expect(contentProblems(source, [different], seen)).toEqual([]);
    expect(contentProblems(source, [repeated], seen)).toEqual([expect.stringContaining("question 3 repeats an exercise")]);
  });

  function rewrite(...parts: [number, number, number][]): Face {
    return { kind: "equation", tokens: parts.flatMap(([top, bottom, target]) => [
      { text: `${top}/${bottom}=` }, { blank: "numerator" }, { text: `/${target}` },
    ]) };
  }

  it("ties both LCM prompts to the following fraction pairs, in order and within the Level 5 cap", () => {
    const source = { ...sheet("5-5", 91), back: side("Find the LCMs and rewrite the matching pairs.", MIXED_REWRITE_TEMPLATE) };
    const lcm = (text: string, number: number): BookItem => ({ ...item(text, number, "lcm.pair"), side: "back" });
    const pair = (number: number, ...parts: [number, number, number][]): BookItem =>
      ({ ...item("", number, "frac.rewrite"), side: "back", face: rewrite(...parts) });
    const first = pair(3, [1, 3, 21], [2, 7, 21]);
    const second = pair(4, [3, 8, 24], [5, 12, 24]);
    const good = [lcm("LCM(3,7)", 1), lcm("LCM(8,12)", 2), first, second];
    expect(linkedRewriteProblems(source, good)).toEqual([]);
    expect(contentProblems(source, good, new Set())).toEqual([]);
    const reported = [lcm("LCM(2,9)", 1), lcm("LCM(4,13)", 2), first, second];
    expect(linkedRewriteProblems(source, reported)).toEqual([
      expect.stringContaining("no matching rewrite in question 3"),
      expect.stringContaining("no matching rewrite in question 4"),
    ]);
    expect(contentProblems(source, reported, new Set())).toContainEqual(expect.stringContaining("least common denominator 52"));
    expect(linkedRewriteProblems(source, [good[0], good[1], second, { ...first, number: 5 }])).toHaveLength(2);
    expect(linkedRewriteProblems(source, [good[0], good[1], pair(3, [1, 3, 42], [2, 7, 42]), second]))
      .toEqual([expect.stringContaining("must use its LCM 21")]);
    const unclear = { ...source, back: side("Find the LCM. Then write the missing numerators.", MIXED_REWRITE_TEMPLATE) };
    expect(linkedRewriteProblems(unclear, good)).toEqual([expect.stringContaining("instruction must ask for the LCMs")]);
  });

  it.each([
    ["77 × 3 + 0", "+ 0"], ["48 × 7 + 0", "+ 0"], ["161 × 4 + 0", "+ 0"],
    ["89 × 7 + 0", "+ 0"], ["432 × 2 + 0", "+ 0"], ["306 × 3 + 0", "+ 0"], ["137 × 2 + 0", "+ 0"],
    ["503 − 0", "− 0"], ["x - 0", "− 0"], ["2 × 1", "× 1"], ["1 × 9", "× 1"],
    ["42 ÷ 1", "÷ 1"], ["2/5 ÷ 3/3", "÷ 1"], ["0 + 7", "+ 0"],
  ])("rejects the seeded identity operation %s", (text, operation) => {
    expect(identityExerciseProblem(expressionFace(text), false)).toContain(operation);
    expect(identityExerciseProblem(expressionFace("77 × 3+2"), false)).toBeNull();
  });

  it("rejects an identity inside a paired rewrite", () => {
    expect(identityExerciseProblem(rewrite([1, 2, 14], [13, 14, 14]))).toBe("has an identity rewrite");
    expect(identityExerciseProblem(rewrite([1, 2, 12], [1, 3, 12]))).toBeNull();
  });

  it("rejects unreduced rewrite sources and identity rewrites on every sheet type", () => {
    const fifth = sheet("5-5", 91);
    const fourth = sheet("5-4", 63);
    const guided = side("Rewrite.", "book-guided-fractions");
    expect(exerciseProblem(fifth, fifth.front, "frac.rewrite", rewrite([2, 4, 12]))).toContain("not in simplest form");
    expect(exerciseProblem(fourth, guided, "frac.rewrite", rewrite([2, 4, 12]))).toContain("not in simplest form");
    expect(exerciseProblem(fourth, guided, "frac.rewrite", rewrite([1, 4, 12]))).toBeNull();
    for (const [numerator, denominator, target] of [[13, 14, 14], [6, 16, 16], [15, 16, 16], [3, 20, 20], [10, 20, 20]] as const) {
      expect(exerciseProblem(fifth, fifth.front, "frac.rewrite", rewrite([numerator, denominator, target]))).toContain("identity rewrite");
    }
  });

  it("counts repeated numerator prompts across sheets and inside paired rows", () => {
    const first = rewrite([2, 4, 12]);
    const taken = new Set(printedExerciseKeys(first, "frac.rewrite", {}));
    const fromAnotherSheet = { ...item("", 1, "frac.rewrite"), face: rewrite([2, 4, 12], [1, 3, 12]) };
    const samePageA = { ...item("", 2, "frac.rewrite"), face: rewrite([1, 2, 14], [1, 7, 14]) };
    const samePageB = { ...item("", 3, "frac.rewrite"), face: rewrite([2, 7, 14], [1, 2, 14]) };
    const source = { ...sheet("5-4", 63), front: side("Rewrite.", "book-guided-fractions") };
    expect(contentProblems(source, [fromAnotherSheet], taken)).toEqual([
      expect.stringContaining("not in simplest form"), expect.stringContaining("repeats an exercise"),
    ]);
    expect(contentProblems(source, [samePageA, samePageB], taken)).toEqual([expect.stringContaining("repeats an exercise")]);
    expect(contentProblems(source, [samePageA], taken)).toEqual([]);
  });

  it("reports both earlier-sheet rewrites in one paired row, and reports a repeat alongside an identity rewrite", () => {
    const earlier = new Set([
      ...printedExerciseKeys(rewrite([2, 6, 12]), "frac.rewrite", {}),
      ...printedExerciseKeys(rewrite([2, 4, 12]), "frac.rewrite", {}),
    ]);
    const together = (number: number, ...parts: [number, number, number][]): BookItem =>
      ({ ...item("", number, "frac.rewrite"), face: rewrite(...parts) });
    const findings = contentProblems(sheet("5-5", 91), [
      together(1, [2, 4, 12], [2, 6, 12]),
      together(2, [1, 2, 14], [5, 7, 14]),
      together(3, [1, 2, 14], [13, 14, 14]),
    ], earlier);
    expect(findings).toEqual([
      expect.stringContaining("question 1 starts a rewrite with a fraction that is not in simplest form"),
      expect.stringContaining("question 1 repeats an exercise in this book (2/4=□/12)"),
      expect.stringContaining("question 1 repeats an exercise in this book (2/6=□/12)"),
      expect.stringContaining("question 3 has an identity rewrite"),
      expect.stringContaining("question 3 repeats an exercise in this book (1/2=□/14)"),
    ]);
  });

  it("checks each printed source and refuses disguised whole-number factors on later levels", () => {
    const source = sheet("7-2", 21);
    const problem = (expression: string, shape = "frac.expression") =>
      exerciseProblem(source, source.front, shape, item(expression, 1, shape).face);
    expect(problem("(1/5 + 1/6) × 3/3")).toContain("× 1");
    expect(problem("(1/5 + 1/6) × 9/3")).toContain("multiplier that is not in simplest form");
    expect(problem("1/6 + 4/6")).toContain("fraction that is not in simplest form");
    expect(problem("x × 1")).toContain("× 1");
    expect(problem("(1/5 + 1/6) × 5/3")).toBeNull();
    expect(problem("4/6", "frac.reduce")).toBeNull();
  });

  it("refuses a worked story repeated with different wording", () => {
    const questions = (words: string, quantities: string[]): BookItem => ({
      ...item("", 1, "story"),
      face: { kind: "story", tokens: [wordToken(words)], unit: "L", blank: "answer" },
      question: { unit: "L", slots: [], solver: { fractionSum: quantities } },
    });
    const practice = questions("Bucket", ["1/6", "3/6"]);
    const seen = new Set(printedExerciseKeys(practice.face, practice.shape, practice.question));
    expect(contentProblems(sheet("5-3", 59), [questions("Paint", ["3/6", "1/6"])], seen))
      .toEqual([expect.stringContaining("repeats an exercise")]);
    expect(contentProblems(sheet("5-3", 59), [questions("Paint", ["1/8", "3/8"])], seen)).toEqual([]);
  });

  it("rejects unreduced fractions in story prompts and accepts simplest-form sources", () => {
    const source = sheet("5-3", 59);
    for (const kind of ["word", "math"] as const) {
      const story = (extra: string): Face => ({ kind: "story", blank: "answer",
        tokens: [wordToken("Add"), { kind, pieces: [extra] }, wordToken("more.")] });
      expect(exerciseProblem(source, source.front, "story", story("3/6"))).toContain("not in simplest form");
      expect(exerciseProblem(source, source.front, "story", story("2 3⁄6"))).toContain("not in simplest form");
      expect(exerciseProblem(source, source.front, "story", story("1/2"))).toBeNull();
      expect(exerciseProblem(source, source.front, "story", story("½"))).toContain("with a slash");
    }
  });

  it("counts the same fractional sum across calculation and story forms and units", () => {
    const story = (unit: string, fractionSum: string[]): BookItem => ({
      ...item("", 1, "story"), face: { kind: "story", blank: "answer", tokens: [wordToken(unit)] },
      question: { slots: [], unit, solver: { fractionSum } },
    });
    const source = sheet("5-5", 99);
    const earlier = new Set(printedExerciseKeys(expressionFace("1/8 + 3/4"), "frac.add", {}));
    const first = story("L", ["3/4", "1/8"]);
    const second = story("m", ["1/8", "3/4"]);
    expect(contentProblems(source, [first], earlier)).toContainEqual(expect.stringContaining("repeats an exercise"));
    expect(contentProblems(source, [second], new Set(printedExerciseKeys(first.face, first.shape, first.question))))
      .toContainEqual(expect.stringContaining("repeats an exercise"));
  });

  it("works generic story shapes whose questions have no theme solver", () => {
    const expression = { changes: [4, -2] as [number, number] };
    const equation = { change: 3, total: 11 };
    const expressionSolution = workedStory(wordExpression.face(expression) as Extract<Face, { kind: "story" }>,
      wordExpression.id, expression, wordExpression.steps(expression));
    const equationSolution = workedStory(wordOneEquation.face(equation) as Extract<Face, { kind: "story" }>,
      wordOneEquation.id, equation, wordOneEquation.steps(equation));
    expect(expressionSolution?.equation.replaceAll(" ", "")).toContain("x+2");
    expect(equationSolution?.equation).toContain("x = 8");
    expect(solutionProblem(expressionSolution!)).toBeNull();
    expect(solutionProblem(equationSolution!)).toBeNull();
  });

  it("rejects subtracting zero in the borrowing method", () => {
    const explanation = "Rewrite one whole. Then subtract the fractions.";
    expect(solutionProblem({ equation: "2 2/5 - 4/5 = (1 - 0) + (7/5 - 4/5) = 1 3/5", explanation }))
      .toContain("by zero in the working");
    expect(solutionProblem({ equation: "2 2/5 − 4/5 = 1 7/5 − 4/5 = 1 3/5", explanation })).toBeNull();
  });

  it("describes only the steps a fraction story actually uses", () => {
    expect(fractionAdditionMethod(["1/9", "4/9"], ["1/9 + 4/9 = 5/9"]))
      .toBe("The bottom numbers are the same. Add the top numbers.");
    expect(fractionAdditionMethod(["2/5", "3/10"], ["2/5 = 4/10", "4/10 + 3/10 = 7/10"]))
      .toBe("Rewrite 2/5 as tenths. Then add the top numbers.");
    expect(fractionAdditionMethod(["1/8", "3/8"], ["1/8 + 3/8 = 4/8", "4/8 = 1/2"]))
      .toBe("The bottom numbers are the same. Add the top numbers and simplify.");
  });

  it("keeps authored Solutions available exclusively to the worked example", () => {
    const source = sheet("5-5", 81);
    source.front.authoredExample = { equation: "LCM(6, 8) = 24", explanation: "Count multiples." };
    const reserved = authoredExampleKeys([source]);
    expect(reserved.problems).toEqual([]);
    expect(contentProblems(source, [item("LCM(8,6)", 1, "lcm.pair")], reserved.keys))
      .toEqual([expect.stringContaining("repeats an exercise")]);
  });

  it("requires a method and finishes a simplifying Solution in lowest terms", () => {
    const explanation = "Add the top numbers. Then divide the top and bottom by 2.";
    expect(solutionProblem({ equation: "11/12 + 11/12 = 22/12 = 1 5/6", explanation })).toBeNull();
    expect(solutionProblem({ equation: "11/12 + 11/12 = 22/12", explanation })).toContain("simplest form");
    expect(solutionProblem({ equation: "7/10 + 7/10 = 7/5", explanation })).toContain("mixed number");
    expect(solutionProblem({ equation: "7/10 + 7/10 = 14/10 = 1 4/10 = 1 2/5", explanation })).toBeNull();
    expect(solutionProblem({ equation: "11/12 + 11/12 = 1 5/6", explanation: "11/12 + 11/12 = 1 5/6" })).toContain("states the method");
  });

  it("requires Solutions on the opener, first mixed forms, and first story only", () => {
    const source = sheet("5-2", 21);
    const exercise = (side: "front" | "back", face: Face): BookItem => ({ ...item("", 1, face.kind === "story" ? "story" : "frac.add"), side, face });
    const story: Face = { kind: "story", tokens: [wordToken("Groups.")], blank: "answer" };
    const entry = (id: string, front: Face, back: Face): PlannedSheet => ({
      sheet: { ...source, id }, attempt: 1, levelName: "5", qr: { front: "front", back: "back" },
      items: [exercise("front", front), exercise("back", back)],
    });
    const requirements = requiredSolutions([
      entry("one", expressionFace("1/7 + 2/7"), expressionFace("1 2/7 + 1/7")),
      entry("two", expressionFace("2 + 1 2/7"), expressionFace("1 2/7 + 2 1/7")),
      entry("three", expressionFace("5/7 + 6/7"), expressionFace("1/3 + 1/6")),
      entry("four", story, story),
    ]);
    expect([...requirements.values()].map(({ reasons }) => reasons[0])).toEqual([
      "the topic opener", "the first practice with adding a mixed number and a fraction",
      "the first practice with adding a whole number and a mixed number", "the first practice with adding two mixed numbers",
      "the first practice with carrying a fraction sum into the whole number",
      "the first practice with rewriting a fraction and then adding", "the first practice with word problems",
    ]);
    expect(solutionCoverageProblems(requirements, [])).toHaveLength(7);
    const pages = [...requirements.values()].map((required, i): PageModel => ({
      id: required.sheetId + required.side, sheetId: required.sheetId, side: required.side, attempt: required.attempt,
      page: 21 + i, levelName: "5", topicCode: "5-2", topicTitle: "Adding fractions",
      instruction: "Add.", template: "", qr: "", size: PAPER, captures: [],
      workedSolutionForms: required.forms.map(form => form.id),
      regions: [{ id: "example", role: "example", item: null, part: null, rect: { x: 0, y: 0, w: 100, h: 50 }, ink: [
        { kind: "text", role: PRINTED_ROLES.exampleCaption, text: "Solution", align: "left", rect: { x: 0, y: 0, w: 100, h: 10 } },
        ...(required.story ? [{ kind: "flow" as const, role: PRINTED_ROLES.exampleStep, tokens: [wordToken("Groups.")], rect: { x: 0, y: 10, w: 100, h: 10 } }] : []),
      ] }],
    }));
    expect(solutionCoverageProblems(requirements, pages)).toEqual([]);
    const wrongForm = pages.map((page, index) => index === 1 ? { ...page, workedSolutionForms: ["add-fractions"] } : page);
    expect(solutionCoverageProblems(requirements, wrongForm)).toEqual([
      "Page 22 needs a Solution worked in the form for adding a mixed number and a fraction.",
    ]);
    const noStory = pages.map((page, index) => index === 6 ? { ...page, regions: [] } : page);
    expect(solutionCoverageProblems(requirements, noStory)).toEqual([expect.stringContaining("first story page")]);
  });

  it("demands larger denominators when the source advances to later mixed-number practice", () => {
    const items = [item("1 1/4 + 1 1/6", 1), item("2 1/3 + 1 1/4", 2), item("2 1/5 + 1 1/3", 3)];
    expect(contentProblems(sheet("5-8", 147), items, new Set())).toEqual([]);
    expect(contentProblems(sheet("5-8", 155), items, new Set())).toEqual([expect.stringContaining("source difficulty")]);
  });

  const regionalBook = (topic: string, example: string, laterExample?: string) => {
    const name = topic.split("-")[0];
    const row = (id: string, denominator: number) => ({
      id, shape: "frac.add", items: 1, limits: { left: "fraction", right: "fraction",
        bottom: { min: denominator, max: denominator }, common: { min: denominator, max: denominator },
        whole: { min: 1, max: 1 }, relation: "equal", regroup: "below", reduction: "any", pairs: "any" },
    });
    const front = { instruction: "Calculate.", template: "example-book-fractions-1x8", rowOrder: "authored",
      rows: [row("review-practice", 3)], authoredExample: { equation: example, explanation: "Use a common denominator. Then combine the top numbers." } };
    const back = { instruction: "Calculate.", template: "book-guided-fractions", rowOrder: "authored", rows: [row("review-recall", 5)] };
    const sheets = [{ id: "one", firstPage: 81, front, back }];
    if (laterExample) sheets.push({ id: "two", firstPage: 83,
      front: { ...front, rows: [row("review-later-practice", 4)],
        authoredExample: { ...front.authoredExample, equation: laterExample } },
      back: { ...back, rows: [row("review-later-recall", 7)] } });
    const snapshot = { format: 1, id: "fraction-book", level: { id: "fraction-level", name, contentRules: "source-content-v1" },
      topics: [{ id: "fraction-topic", code: topic, title: "Fraction arithmetic", sheets: sheets.map(sheet => sheet.id) }], sheets };
    const book = { bookId: "book", childId: "sample", sheets: sheets.map(({ id }) => ({
      sheetId: id, attempt: 1, qr: { front: id + "-front", back: id + "-back" },
    })) };
    return { snapshot, book };
  };

  it("refuses an LCD above 24 on Level 5 by default and allows a level to tighten the cap", () => {
    expect(planBook(regionalBook("5-5", "1/6 + 1/8 = 7/24")).ok).toBe(true);
    expect(planBook(regionalBook("5-5", "1/5 + 1/6 = 11/30"))).toMatchObject({
      ok: false, problems: [expect.stringContaining("least common denominator 30; this workbook caps it at 24")],
    });
    expect(commonDenominatorLimit({ ...sheet("5-5", 81), maxCommonDenominator: 30 })).toBe(24);
    expect(commonDenominatorLimit({ ...sheet("7-1", 1), maxCommonDenominator: 20 })).toBe(20);
  });

  it("refuses a Solution using the same operands as practice when its rows cannot replace it", () => {
    expect(planBook(regionalBook("7-1", "1/2 + 1/4 = 3/4", "1/2 - 1/5 = 3/10")).ok).toBe(true);
    expect(planBook(regionalBook("7-1", "1/2 + 1/4 = 3/4", "1/4 - 1/4 = 0"))).toMatchObject({
      ok: false, problems: [expect.stringContaining("cannot provide an unused worked Solution for the existing Solution")],
    });
  });

  it("replaces a kept Solution that shares its operands with a question on the page", () => {
    const { snapshot, book } = regionalBook("7-1", "1/2 + 1/4 = 3/4", "1/9 + 1/9 = 2/9");
    const front = snapshot.sheets[1].front;
    const limits = { left: "fraction", right: "fraction", bottom: { min: 17, max: 17 }, common: { min: 17, max: 17 }, whole: { min: 1, max: 1 }, relation: "equal" };
    const rows = [
      { id: "later-add", shape: "frac.add", items: 2, limits: { ...limits, regroup: "below", reduction: "any", pairs: "any" } },
      { id: "later-sub", shape: "frac.sub", items: 1, limits: { ...limits, borrow: "never", reduces: "allowed", equalWholes: "allowed", zero: "never" } },
    ];
    const bookWith = (equation: string) => ({ book, snapshot: { ...snapshot, sheets: [snapshot.sheets[0],
      { ...snapshot.sheets[1], front: { ...front, rows, authoredExample: { ...front.authoredExample, equation } } }] } });
    // The second sheet introduces subtraction, so it must have a Solution. The third only keeps the one it came with.
    const later = (equation: string) => {
      const made = bookWith("8/9 - 1/9 = 7/9");
      const [, second] = made.snapshot.sheets;
      const third = { ...second, id: "three", firstPage: 85,
        front: { ...second.front, rows: rows.map(row => ({ ...row, id: row.id + "-again" })), authoredExample: { ...front.authoredExample, equation } },
        back: { ...second.back, rows: [{ ...second.back.rows[0], id: "third-recall", limits: { ...second.back.rows[0].limits, bottom: { min: 11, max: 11 }, common: { min: 11, max: 11 } } }] } };
      return { snapshot: { ...made.snapshot, topics: [{ ...snapshot.topics[0], sheets: ["one", "two", "three"] }], sheets: [...made.snapshot.sheets, third] },
        book: { ...book, sheets: [...book.sheets, { sheetId: "three", attempt: 1, qr: { front: "three-front", back: "three-back" } }] } };
    };
    const solution = (equation: string) => {
      const plan = planBook(later(equation));
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      return { equation: plan.source.sheets[2].sheet.front.authoredExample!.equation,
        questions: plan.items.filter(({ sheetId, side }) => sheetId === "three" && side === "front") };
    };
    const kept = "7/8 - 1/8 = 6/8 = 3/4";
    const { equation, questions } = solution(kept);
    expect(equation).toBe(kept);
    const [left, right] = questions[0].face.kind === "equation" ? questions[0].face.tokens.map(token => "blank" in token ? "" : faceTokenText(token)).join(" ").match(/\d+(?=\s*[/⁄])/g)!.map(Number).sort((a, b) => b - a) : [];
    const clashing = `${left}/17 - ${right}/17 = ${left - right}/17`;
    const replaced = solution(clashing);
    expect(replaced.questions.map(item => item.face)).toEqual(questions.map(item => item.face));
    expect(replaced.equation).not.toBe(clashing);
    expect(replaced.equation).toMatch(/^\d+\/17 [−-] \d+\/17 = /);
  });

  it("detects the same printed answer from different operands in either worked equation", () => {
    const source = sheet("5-16", 309);
    const example = {
      equation: "5/6 × 4 4/7 = 5/6 × 32/7 = 80/21 = 3 17/21",
      explanation: "Convert the mixed number. Multiply, then divide the top.",
    };
    const question = {
      ...item("6/7 × 4 4/9", 5, "frac.mul"),
      answer: { parts: [{ name: "answer", kind: "fraction" as const, value: "3 17⁄21" }] },
    };
    const distinct = { equation: "5/9 × 3 = 5/9 × 3/1 = 15/9 = 1 2/3", explanation: "Write the whole over one." };
    const problems = (worked: typeof example & { companion?: typeof example }) => solutionOverlapProblems([{
      sheet: { ...source, front: { ...side("Multiply.", "example-book-fractions-1x8"), authoredExample: worked } },
      items: [question], attempt: 1, levelName: "5", qr: { front: "front", back: "back" },
    }]);
    expect(problems(example)).toEqual([expect.stringContaining("same printed answer as a question on the page (question 5)")]);
    expect(problems({ ...distinct, companion: example })).toEqual(problems(example));
    expect(problems(distinct)).toEqual([]);
  });

  it("refuses a worked story that uses either order of a practice story’s quantities", () => {
    const storyTokens = (prompt: string) => prompt.split(" ").map(wordToken);
    const source = sheet("5-1", 19);
    const question: BookItem = {
      ...item("", 1, "story"), face: { kind: "story", blank: "answer", tokens: storyTokens("There are 9 piles of 6 cards.") },
      answer: { parts: [{ name: "answer", kind: "quantity", value: "54", unit: "cards" }] },
    };
    const example = {
      explanation: "Multiply the number of groups by the amount in each group.",
      storyPrompt: storyTokens("There are 6 stacks with 9 cards in each."),
      equation: "6 × 9 = 54 cards",
    };
    const entry: PlannedSheet = {
      sheet: { ...source, front: { ...side("Read each story.", "example-book-fractions-1x8"), authoredExample: example } },
      items: [question], attempt: 1, levelName: "5", qr: { front: "front", back: "back" },
    };
    expect(solutionOverlapProblems([entry])).toEqual([expect.stringContaining("question 1")]);
    source.front = { ...entry.sheet.front, authoredExample: { ...example,
      storyPrompt: storyTokens("There are 9 stacks with 12 cards in each."), equation: "9 × 12 = 108 cards",
    } };
    expect(solutionOverlapProblems([{ ...entry, sheet: source }])).toEqual([]);
  });

  it("requires the first bracket division to print the bracket and work through the remainder", () => {
    const source = sheet("5-1", 7);
    const face = { kind: "bracket", inside: "84", outside: "9", workLines: 2,
      above: [{ blank: "quotient" }, { text: "R" }, { blank: "remainder" }] } as const;
    const bracket: Extract<Face, { kind: "bracket" }> = { ...face, above: [...face.above] };
    const entry: PlannedSheet = { sheet: source, attempt: 1, levelName: "5", qr: { front: "front", back: "back" },
      items: [{ ...item("", 1, "div.remainder"), face: bracket }] };
    const requirements = requiredSolutions([entry]);
    const rect = { x: 40, y: 88, w: 530, h: 47 };
    const page = (authored: Parameters<typeof exampleInk>[3]): PageModel => ({
      id: "nine", sheetId: source.id, side: "front", attempt: 1, page: 9, levelName: "5", topicCode: "5-1",
      topicTitle: "Division", instruction: "Divide.", template: "", qr: "", size: PAPER, captures: [],
      workedSolutionForms: ["long-division"],
      regions: [{ id: "example", role: "example", item: null, part: null, rect, ink: exampleInk(rect, null, "Solution", authored) }],
    });
    expect(solutionCoverageProblems(requirements, [page({
      equation: "84 ÷ 9 = 9 R3", explanation: "Divide. Multiply back to check the remainder.",
    })])).toEqual([expect.stringContaining("needs a division bracket and worked steps")]);
    const good = bracketSolution(bracket);
    expect(good.explanation).toBe("9 goes into 84 nine times. 9 × 9 = 81. 84 − 81 leaves 3. The remainder is 3.");
    expect(solutionCoverageProblems(requirements, [page(good)])).toEqual([]);
    const noProduct = { ...good, bracketDivision: { ...good.bracketDivision!,
      lines: ["9 goes into 84 nine times. 84 − 81 leaves 3.", "The remainder is 3."],
    } };
    expect(solutionCoverageProblems(requirements, [page(noProduct)])).toEqual([expect.stringContaining("needs the multiplication fact")]);
    const noSubtraction = { ...good, bracketDivision: { ...good.bracketDivision!,
      lines: ["9 goes into 84 nine times and leaves 3.", "The remainder is 3."],
    } };
    expect(solutionCoverageProblems(requirements, [page(noSubtraction)])).toEqual([expect.stringContaining("with a subtraction")]);
  });

  it("requires separate first worked forms for carrying with a remaining fraction and for two rewrite boxes", () => {
    const source = sheet("5-2", 25);
    const question = (number: number, text: string, shape = "frac.add") => ({
      ...item(text, number, shape), face: expressionFace(text),
    });
    const sheets: PlannedSheet[] = [
      [question(1, "9/13 + 4/13"), question(2, "6/7 + 5/7")],
      [question(1, "1 6/11 + 6/11")],
      [question(1, "1 4/5 + 2 3/5")],
      [question(1, "1/6 + 1/3", "frac.add-both-guided")],
    ].map((items, index) => {
      const id = "form-" + index;
      return { sheet: { ...source, id }, attempt: 1, levelName: "5", qr: { front: "front", back: "back" },
        items: items.map(asked => ({ ...asked, sheetId: id, side: "front" })) };
    });
    const requirements = requiredSolutions(sheets);
    const first = [...requirements.values()];
    expect(first.map(required => required.forms.at(-1)?.id)).toEqual([
      "fraction-carry-with-fraction", "one-mixed-carry-with-fraction", "two-mixed-carry-with-fraction", "add-with-two-rewrite-boxes",
    ]);
    const panel = { x: 40, y: 88, w: 530, h: 67 };
    const pages = first.map((required, index): PageModel => ({
      id: required.sheetId, sheetId: required.sheetId, side: "front", attempt: 1, page: [27, 31, 35, 71][index],
      levelName: "5", topicCode: "5-2", topicTitle: "Add", instruction: "Calculate.", template: "", qr: "",
      size: PAPER, captures: [],
      workedSolutionForms: required.forms.map(form => form.id),
      regions: [{ id: "example", role: "example", item: null, part: null, rect: panel, ink: exampleInk(panel, null) }],
    }));
    expect(solutionCoverageProblems(requirements, pages)).toEqual([]);
    const audited = pages.map((page, index) => ({
      ...page,
      regions: index === 1 || index === 3 ? [] : page.regions,
      workedSolutionForms: page.workedSolutionForms?.filter(form => !form.endsWith("-carry-with-fraction")),
    }));
    expect(solutionCoverageProblems(requirements, audited)).toEqual([27, 31, 35, 71].map(page => expect.stringContaining("Page " + page)));
  });

  it.each([
    ["1/3 + 1/4", "2 1/3 + 1/4", "rewrite-both-one-mixed-then-add"],
    ["2 1/3 + 1 1/4", "2 2/3 + 1 3/4", "rewrite-both-two-mixed-then-add-and-carry"],
    ["5/6 + 1/3", "5/6 + 3/4", "rewrite-both-proper-then-add-and-carry"],
    ["4 2/3 − 2 1/6", "4 2/3 − 2 1/4", "rewrite-both-two-mixed-then-subtract"],
    ["3 2/3 − 2/9", "3 2/3 − 1/4", "rewrite-both-one-mixed-then-subtract"],
    ["3 1/3 − 5/6", "3 1/3 − 3/4", "rewrite-both-one-mixed-then-subtract-and-borrow"],
    ["3 1/3 − 1 5/6", "3 1/3 − 1 3/4", "rewrite-both-two-mixed-then-subtract-and-borrow"],
  ])("requires a first-use panel when %s has not taught %s", (earlier, first, required) => {
    const source = sheet("5-8", 1);
    const entries = [earlier, first, first].map((expression, index): PlannedSheet => {
      const id = "rename-" + index;
      const shape = expression.includes("+") ? "frac.add" : "frac.sub";
      return {
        sheet: { ...source, id }, attempt: 1, levelName: "5", qr: { front: "", back: "" },
        items: [{ ...item(expression, 1, shape), sheetId: id, face: expressionFace(expression) }],
      };
    });
    const requirements = requiredSolutions(entries);
    const fixture = [...requirements.values()].flatMap(requirement => requirement.forms
      .filter(form => form.id === required).map(() => requirement.sheetId));
    expect(fixture).toEqual(["rename-1"]);
    const missing: PageModel = {
      id: "first", sheetId: "rename-1", side: "front", attempt: 1, page: 5, levelName: "5",
      topicCode: "5-8", topicTitle: "Practice", instruction: "", template: "", qr: "",
      size: PAPER, captures: [], regions: [],
    };
    expect(solutionCoverageProblems(requirements, [missing])).toEqual(expect.arrayContaining([
      expect.stringContaining("Page 5 needs a worked Solution"),
    ]));
  });

  it.each([
    ["rewrite-both-one-mixed-then-add", "2 1/3 + 1/4 = 2 7/12", "2 1/3 + 1/4 = 2 4/12 + 3/12 = 2 7/12"],
    ["rewrite-both-two-mixed-then-add-and-carry", "2 2/3 + 1 3/4 = 3 + 17/12 = 4 5/12",
      "2 2/3 + 1 3/4 = 2 8/12 + 1 9/12 = 3 + 17/12 = 4 5/12"],
    ["rewrite-both-two-mixed-then-add-and-carry", "2 2/3 + 1 3/4 = 2 8/12 + 1 9/12 = 4 5/12",
      "2 2/3 + 1 3/4 = 2 8/12 + 1 9/12 = 3 + 17/12 = 4 5/12"],
    ["rewrite-both-one-mixed-then-subtract-and-borrow", "3 1/3 − 3/4 = 2 16/12 − 9/12 = 2 7/12",
      "3 1/3 − 3/4 = 3 4/12 − 9/12 = 2 16/12 − 9/12 = 2 7/12"],
    ["rewrite-both-two-mixed-then-subtract-and-borrow", "3 1/3 − 1 3/4 = 3 4/12 − 1 9/12 = 1 7/12",
      "3 1/3 − 1 3/4 = 3 4/12 − 1 9/12 = 2 16/12 − 1 9/12 = 1 7/12"],
  ])("requires the combined method in a worked %s chain", (form, omitted, worked) => {
    expect(solutionTransitionProblem(omitted, [form])).toMatch(/^must show/);
    expect(solutionTransitionProblem(worked, [form])).toBeNull();
  });

  it.each([
    ["fraction-carry-with-fraction", "6/7 + 5/7 = 1 4/7", "6/7 + 5/7 = 11/7 = 1 4/7"],
    ["one-mixed-carry-with-fraction", "3 5/9 + 7/9 = 4 1/3", "3 5/9 + 7/9 = 3 + 12/9 = 4 1/3"],
    ["two-mixed-carry", "5 4/17 + 1 13/17 = 7", "5 4/17 + 1 13/17 = 6 + 17/17 = 7"],
    ["two-mixed-carry-with-fraction", "5 7/19 + 8 14/19 = 14 2/19", "5 7/19 + 8 14/19 = 13 + 21/19 = 14 2/19"],
    ["add-with-two-rewrite-boxes", "1/2 + 7/12 = 1 1/12", "1/2 + 7/12 = 6/12 + 7/12 = 13/12 = 1 1/12"],
    ["rewrite-both-then-add", "3/8 + 5/12 = 19/24", "3/8 + 5/12 = 9/24 + 10/24 = 19/24"],
    ["borrow-two-mixed-after-rewrite", "3 1/12 - 1 1/4 = 1 5/6", "3 1/12 - 1 1/4 = 2 13/12 - 1 3/12 = 1 5/6"],
    ["borrow-whole-minus-mixed", "2 − 1 3/5 = 2/5", "2 − 1 3/5 = 1 5/5 − 1 3/5 = 2/5"],
    ["borrow-whole-minus-fraction", "1 − 4/7 = 3/7", "1 − 4/7 = 7/7 − 4/7 = 3/7"],
    ["product-fraction-mixed", "2/7 × 1 1/6 = 1/3", "2/7 × 1 1/6 = 2/7 × 7/6 = 1/3"],
    ["product-mixed-mixed", "1 1/6 × 1 1/8 = 1 5/16", "1 1/6 × 1 1/8 = 7/6 × 9/8 = 1 5/16"],
    ["product-fraction-whole", "3/5 × 4 = 2 2/5", "3/5 × 4 = 3/5 × 4/1 = 12/5 = 2 2/5"],
    ["product-fraction-mixed-to-mixed", "2/7 × 1 1/6 = 2/7 × 7/6 = 14/42 = 1/3", "8/9 × 2 7/8 = 8/9 × 23/8 = 23/1 × 1/9 = 23/9 = 2 5/9"],
    ["product-fraction-whole-to-mixed", "4/9 × 2 = 4/9 × 2/1 = 8/9", "3/5 × 4 = 3/5 × 4/1 = 12/5 = 2 2/5"],
    ["product-mixed-whole", "2 1/8 × 3 = 6 3/8", "2 1/8 × 3 = 17/8 × 3/1 = 51/8 = 6 3/8"],
    ["quotient-whole-fraction", "4 ÷ 2/7 = 14", "4 ÷ 2/7 = 4/1 × 7/2 = 28/2 = 14"],
    ["quotient-mixed-fraction", "1 1/7 ÷ 2/7 = 4", "1 1/7 ÷ 2/7 = 8/7 × 7/2 = 56/14 = 4"],
    ["quotient-mixed-whole", "2 1/7 ÷ 3 = 5/7", "2 1/7 ÷ 3 = 15/7 × 1/3 = 15/21 = 5/7"],
  ])("refuses a correct answer that skips its first %s working", (form, omitted, worked) => {
    expect(solutionTransitionProblem(omitted, [form])).toMatch(/^must show/);
    expect(solutionTransitionProblem(worked, [form])).toBeNull();
  });

  it.each([
    ["frac.add", "2 + 9/16", ["add-whole-and-fraction"]],
    ["frac.add", "1 + 11 2/19", ["add-whole-and-mixed"]],
    ["frac.mul", "8/9 × 2 7/8", ["product-fraction-mixed", "product-fraction-mixed-to-mixed"]],
    ["frac.mul", "2 7/8 × 8/9", ["product-fraction-mixed", "product-fraction-mixed-to-mixed"]],
    ["frac.mul", "2/7 × 4", ["product-fraction-whole", "product-fraction-whole-to-mixed"]],
    ["frac.mul", "4 × 5/9", ["product-fraction-whole", "product-fraction-whole-to-mixed"]],
    ["frac.mul", "4/9 × 2", ["product-fraction-whole"]],
    ["frac.mul", "2/5 × 5", ["product-fraction-whole"]],
  ])("classifies %s %s by the operands and the product it actually gives", (shape, expression, forms) => {
    expect(formsForQuestion({ shape, face: expressionFace(expression) }).map(form => form.id)).toEqual(forms);
  });

  it.each([
    "3/5 × 4 = 3/5 × 4/1 = 2 2/5",
    "3/5 × 4 = 6/5 × 2/1 = 12/5 = 2 2/5",
    "3/5 × 4 = 3/5 × 4/1 = 13/5 = 2 2/5",
    "3/5 × 4 = 3/5 × 4/1 = 12/5 = 2 4/10",
  ])("rejects missing or invalid product working in %s", equation => {
    expect(solutionTransitionProblem(equation, ["product-fraction-whole-to-mixed"])).not.toBeNull();
  });
  it("fails the book plan when a legal row cannot provide distinct exercises, while replaying legacy requests", () => {
    const row = { id: "lcm", shape: "lcm.pair", items: 1, limits: { numbers: { min: 5, max: 6 }, form: "any" } };
    const face = { instruction: "Find the lowest common multiple.", template: "book-lcm-1x8", rows: [row] };
    const snapshot = {
      id: "sample-level", format: 1, level: { id: "fifth", name: "5", contentRules: "source-content-v1" },
      topics: [{ id: "multiples", code: "5-5", title: "Lowest common multiples", sheets: ["one"] }],
      sheets: [{ id: "one", firstPage: 81, front: face, back: { ...face, rows: [{ ...row, id: "lcm-back" }] } }],
    };
    const book = { bookId: "book", childId: "sample", sheets: [{ sheetId: "one", attempt: 1, qr: { front: "a", back: "b" } }] };
    const legacy = planBook({ book, snapshot }, undefined, undefined, { legacyContent: true });
    expect(legacy.ok).toBe(true);
    expect(planBook({ book: { ...book, contentRules: WORKBOOK_CONTENT_RULES }, snapshot })).toMatchObject({
      ok: false, problems: [expect.stringContaining("repeats an exercise")],
    });
  });
});
