import { describe, expect, it } from "vitest";
import type { SnapshotSheet } from "../bank/snapshot";
import { planBook } from "../build/build-book";
import { MIXED_REWRITE_TEMPLATE, wordToken, type BookItem, type Face } from "../contract";
import { authoredExampleKeys } from "../build/content-examples";
import { lcmPair } from "../shapes/lcm-pair";
import { TEMPLATES } from "../layout/templates";
import type { PlannedSheet } from "../layout/build-pages";
import { solutionProblem } from "./solution-rules";
import { formsForQuestion } from "./solution-forms";
import { expressionFace } from "../shapes/fraction";
import { contentProblems, exerciseDenominator, exerciseProblem, identityExerciseProblem, linkedRewriteProblems, printedExerciseKey, printedExerciseKeys, WORKBOOK_CONTENT_RULES } from "./content-rules";
import { commonDenominatorLimit } from "./common-denominator";
import { levelFiveDenominatorCap } from "./level-five-denominators";
import { sharesWithSolution, solutionOverlapProblems } from "./solution-operands";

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

  it("rejects subtracting zero in the borrowing method", () => {
    const explanation = "Rewrite one whole. Then subtract the fractions.";
    expect(solutionProblem({ equation: "2 2/5 - 4/5 = (1 - 0) + (7/5 - 4/5) = 1 3/5", explanation }))
      .toContain("by zero in the working");
    expect(solutionProblem({ equation: "2 2/5 − 4/5 = 1 7/5 − 4/5 = 1 3/5", explanation })).toBeNull();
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

  // .design/decisions.md, "Stored Solutions on new-rules Level 5 pages".
  describe("a stored Solution on a page of questions", () => {
    /** One front with a stored Solution, and eight questions over 11 beside it. */
    const bookWith = (equation: string | null, childId = "sample", attempt = 1) => {
      const { snapshot, book } = regionalBook("5-2", "1/9 + 1/9 = 2/9");
      const [sheet] = snapshot.sheets;
      const { authoredExample, ...front } = sheet.front;
      const limits = { left: "fraction", right: "fraction", bottom: { min: 11, max: 11 }, common: { min: 11, max: 11 }, whole: { min: 1, max: 1 },
        relation: "equal", regroup: "below", reduction: "any", pairs: "any" };
      Object.assign(sheet, { front: { ...front, template: equation ? front.template : "book-guided-fractions",
        rows: [{ id: "over-11", shape: "frac.add", items: 8, limits }], ...(equation && { authoredExample: { ...authoredExample, equation } }) } });
      return { snapshot, book: { ...book, childId, pageLayout: "level-5-compact", sheets: [{ ...book.sheets[0], attempt }] } };
    };
    const front = (given: ReturnType<typeof bookWith>) => {
      const plan = planBook(given);
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      return { page: plan.pages[0], questions: plan.items.filter(({ side }) => side === "front") };
    };
    const solutionOf = ({ page }: ReturnType<typeof front>) => page.regions.filter(({ role }) => role === "example");
    const children = Array.from({ length: 12 }, (_, i) => `child-${i}`);

    it("prints the same for every child, the first time and when the sheet comes back", () => {
      const equation = "3/11 + 5/11 = 8/11";
      const printed = children.flatMap(child => [1, 2].map(attempt => front(bookWith(equation, child, attempt))));
      expect(solutionOf(printed[0])).toHaveLength(1);
      const drawn = (one: (typeof printed)[number]) => solutionOf(one).map(({ rect, ink }) => ({ rect, ink }));
      for (const one of printed) expect(drawn(one)).toEqual(drawn(printed[0]));
      expect(new Set(printed.map(({ questions }) => JSON.stringify(questions.map(({ face }) => face)))).size).toBeGreaterThan(1);
    });

    it("keeps the questions with its numbers or its answer off its side", () => {
      const equation = "3/11 + 5/11 = 8/11", worked = { equation, explanation: "Add the top numbers." };
      const clashes = (given: (child: string) => ReturnType<typeof bookWith>) =>
        children.flatMap(child => front(given(child)).questions.filter(question => sharesWithSolution(worked, question)));
      // Without the Solution the same row asks such questions, so the row is able to clash.
      expect(clashes(child => bookWith(null, child)).length).toBeGreaterThan(0);
      expect(clashes(child => bookWith(equation, child))).toEqual([]);
    });

    it("leaves out the box of a topic opener with no stored Solution, and still makes the book", () => {
      expect(solutionOf(front(bookWith(null)))).toEqual([]);
    });

    it("never changes a stored Solution when its row has no other question", () => {
      const { snapshot, book } = regionalBook("7-1", "1/2 + 1/4 = 3/4", "1/4 - 1/4 = 0");
      expect(planBook({ snapshot, book })).toMatchObject({ ok: false, problems: [expect.stringContaining("no eligible question")] });
    });
  });

  it("detects the same printed answer from different operands", () => {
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
    const problems = (worked: typeof example) => solutionOverlapProblems([{
      sheet: { ...source, front: { ...side("Multiply.", "example-book-fractions-1x8"), authoredExample: worked } },
      items: [question], attempt: 1, levelName: "5", qr: { front: "front", back: "back" },
    }]);
    expect(problems(example)).toEqual([expect.stringContaining("same printed answer as a question on the page (question 5)")]);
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
