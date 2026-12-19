import { describe, expect, it } from "vitest";
import type { SnapshotSheet } from "../bank/snapshot";
import { planBook } from "../build/build-book";
import { MIXED_REWRITE_TEMPLATE, wordToken, type BookItem, type Face } from "../contract";
import { authoredExampleKeys } from "../build/content-examples";
import { toMixed } from "../shapes/fraction-convert";
import { lcmPair } from "../shapes/lcm-pair";
import { TEMPLATES } from "../layout/templates";
import type { PlannedSheet } from "../layout/build-pages";
import { solutionProblem } from "./solution-rules";
import { formsForQuestion } from "./solution-forms";
import { expressionFace } from "../shapes/fraction";
import { contentProblems, exerciseDenominator, exerciseProblem, identityExerciseProblem, linkedRewriteProblems, printedExerciseKey, printedExerciseKeys, WORKBOOK_CONTENT_RULES } from "./content-rules";
import { commonDenominatorLimit } from "./common-denominator";
import { levelFiveDenominatorCap, levelFiveDenominatorFloor } from "./level-five-denominators";
import { sharesWithSolution, solutionOverlapProblems } from "./solution-operands";

const side = (instruction = "Calculate. Write your answer.", id = "book-lcm-1x8") => ({ instruction, template: TEMPLATES.get(id)!, rows: [] });
const sheet = (code: string, firstPage: number, instruction?: string): SnapshotSheet =>
  ({ id: "practice", topic: { id: "practice-topic", code, title: "Practice" }, firstPage, front: side(instruction), back: side(instruction) });

type PlanCase = [code: string, page: number, expression: string, issue: string | null, face?: "front" | "back"];

describe("workbook content rules", () => {
  it("keeps reducible inputs on the three Level 6 simplify-first sides", () => {
    const given = { top: 28, bottom: 8 };
    const limits = { bottom: { min: 6, max: 20 }, whole: { min: 1, max: 7 }, wholeAnswer: "never", reduces: "only" };
    const front = { ...side(), rows: [{ id: "a-practice-1", items: 6, shape: toMixed, limits }] };
    const back = { ...side(), rows: [{ id: "b-practice-2", items: 4, shape: toMixed, limits }] };
    const seven: SnapshotSheet = { ...sheet("6-1", 13), id: "l6-t01-s07", front, back };
    const eight: SnapshotSheet = { ...seven, id: "l6-t01-s08", firstPage: 15,
      back: { ...back, rows: [{ ...back.rows[0], id: "b-review-1" }] } };
    const problem = (source: SnapshotSheet, face: "front" | "back") =>
      exerciseProblem(source, source[face], toMixed.id, toMixed.face(given), given);
    expect(problem(seven, "front")).toBeNull();
    expect(problem(seven, "back")).toBeNull();
    expect(problem(eight, "back")).toBeNull();
    expect(problem(eight, "front")).toContain("not in simplest form");
    expect(problem({ ...seven, id: "l6-t01-s06" }, "front")).toContain("not in simplest form");
    expect(toMixed.answer(given).parts[0].value).toBe("3 1/2");
  });

  it("allows exact Level 6 review quotients and rejects identities", () => {
    const limits = { bottom: { min: 3, max: 11 }, whole: { min: 1, max: 7 }, wholeAnswer: "only" };
    const review = { ...side(), rows: [{ id: "b-review-1", items: 2, shape: toMixed, limits }] };
    const source: SnapshotSheet = { ...sheet("6-1", 9), id: "l6-t01-s05", back: review };
    const problem = (input: SnapshotSheet, top: number, bottom: number) => {
      const given = { top, bottom };
      return exerciseProblem(input, input.back, toMixed.id, toMixed.face(given), given);
    };
    expect(problem(source, 18, 6)).toBeNull();
    expect(problem(source, 6, 6)).toContain("identity quotient");
    expect(problem(source, 18, 8)).toContain("not in simplest form");
    expect(problem({ ...source, id: "l6-t01-s06" }, 18, 6)).toContain("not in simplest form");
  });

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

  it.each<PlanCase>([
    ["5-4", 73, "1/4 + 1/6", "related denominators"],
    ["5-4", 75, "1/4 + 1/6", null],
    ["5-4", 77, "5/6 + 7/9", null],
    ["5-4", 79, "1/4 + 1/6", "related denominators"],
    ...(["front", "back"] as const).flatMap((face): PlanCase[] => [
      ["5-7", 127, "1/6 + 5/18", null, face],
      ["5-7", 127, "1/5 + 1/6", null, face],
      ["5-7", 127, "1/6 + 1/10", "coprime or nested denominators", face],
      ["5-7", 131, "1/6 + 5/18", null, face],
      ["5-7", 131, "1/5 + 1/6", null, face],
      ["5-7", 131, "1/6 + 5/6", "coprime or nested denominators", face],
      ["5-7", 133, "1/5 + 1/6", null, face],
      ["5-7", 133, "1/6 + 5/18", "coprime denominators", face],
    ]),
    ["5-8", 143, "1 2/3 + 2 3/4", "without a carry"],
    ["5-8", 143, "1/3 + 1/4", "requires a mixed-number sum"],
    ["5-8", 147, "1 2/3 + 2 3/4", null],
    ["5-8", 147, "1/3 + 1/4", "requires a mixed-number sum"],
    ["5-8", 149, "2/3 + 3/4", null],
    ["5-8", 151, "1/3 + 1/4", null],
    ["5-8", 151, "2/3 + 3/4", "without a carry"],
    ["5-8", 151, "1 2/3 + 2 3/4", "without a carry"],
    ["5-8", 155, "1 2/3 + 2 3/4", null],
    ["5-8", 157, "2/3 + 3/4", null],
    ["5-8", 159, "1 2/3 + 2 3/4", "without a carry"],
    ["5-9", 163, "1 1/3 + 2 1/4", null],
    ["5-9", 165, "1 1/3 + 2 1/4", null],
    ["5-9", 169, "1 1/3 + 2 1/4", "with a carry"],
    ["5-9", 173, "1 1/3 + 2 1/4", null],
    ["5-9", 173, "1 2/3 + 2 3/4", null],
    ["5-9", 177, "1 1/3 + 2 1/4", null],
    ["5-16", 301, "3 × 2/7", null, "front"],
    ["5-16", 307, "2 1/3 × 4", null, "back"],
    ["5-16", 303, "2/3 × 1 1/4", "whole-number factor", "front"],
    ["5-16", 309, "2/3 × 3/8", null, "front"],
    ["5-16", 309, "2/3 × 3/8", null, "back"],
    ["5-16", 309, "4/9 × 1 1/2", "whole-number factor", "front"],
    ["5-16", 309, "4/9 × 1 1/2", "whole-number factor", "back"],
    ["5-16", 311, "2/3 × 1 1/4", null, "front"],
    ["5-16", 311, "2/3 × 1 1/4", null, "back"],
    ["5-16", 311, "2/3 × 3/8", "whole-number factor", "front"],
    ["5-16", 311, "2/3 × 3/8", "whole-number factor", "back"],
    ["5-16", 313, "4/9 × 1 1/2", "whole-number factor", "front"],
    ["5-16", 313, "4/9 × 1 1/2", null, "back"],
    ["5-16", 313, "2/3 × 3/8", "whole-number factor", "back"],
    ["5-16", 315, "4/9 × 3/8", null, "front"],
    ["5-16", 315, "4/9 × 3/8", null, "back"],
    ["5-16", 315, "4/9 × 1 1/2", null, "front"],
    ["5-16", 315, "4/9 × 1 1/2", null, "back"],
    ["5-16", 317, "4/9 × 3/8", null, "front"],
    ["5-16", 317, "4/9 × 1 1/2", null, "back"],
    ["5-16", 319, "4/9 × 1 1/2", "whole-number factor", "front"],
    ...[301, 309, 311, 313, 315, 317].flatMap(page => (["front", "back"] as const).map((face): PlanCase => ["5-16", page, "1 1/2 × 2 1/3", "whole-number factor", face])),
  ])("follows the plan on %s page %i for %s", (code, page, expression, issue, face = "front") => {
    const source = sheet(code, page);
    const problem = exerciseProblem(source, source[face], code === "5-16" ? "frac.mul" : "frac.add", expressionFace(expression));
    if (issue === null) expect(problem).toBeNull();
    else expect(problem).toContain(issue);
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

  it("allows an LCM of 42 but refuses 44 on the Level 5 LCM opener", () => {
    const source = sheet("5-5", 81, "Find the lowest common multiple of each pair.");
    const within = { a: 6, b: 7 };
    const above = { a: 4, b: 11 };
    expect(exerciseProblem(source, source.front, lcmPair.id, lcmPair.face(within), within)).toBeNull();
    expect(exerciseProblem(source, source.front, lcmPair.id, lcmPair.face(above), above))
      .toBe("has denominator 44; the source sheet caps it at 42");
  });

  it("keeps the limits of the other nine sheets in the Level 5 LCM topic", () => {
    const pages = [83, 85, 87, 89, 91, 93, 95, 97, 99];
    expect(pages.map(page => levelFiveDenominatorCap("5-5", page, "lcm.pair")))
      .toEqual([20, 60, 60, 60, 60, 42, 42, 42, 42]);
    expect(pages.map(page => levelFiveDenominatorCap("5-5", page, "frac.add")))
      .toEqual([20, 60, 60, 60, 42, 42, 42, 42, 42]);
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
    const steps = { ...source, back: side("Find each LCM. Then write the missing numerators.", MIXED_REWRITE_TEMPLATE) };
    expect(linkedRewriteProblems(steps, good)).toEqual([]);
    const unclear = { ...source, back: side("Find the LCM. Write the missing numerators.", MIXED_REWRITE_TEMPLATE) };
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

  it("refuses an LCD above 24 on the opening 5-5 sheet and allows a level to tighten the cap", () => {
    expect(planBook(regionalBook("5-5", "1/6 + 1/8 = 7/24")).ok).toBe(true);
    expect(planBook(regionalBook("5-5", "1/5 + 1/6 = 11/30"))).toMatchObject({
      ok: false, problems: [expect.stringContaining("least common denominator 30; this workbook caps it at 24")],
    });
    expect(commonDenominatorLimit({ ...sheet("5-5", 81), maxCommonDenominator: 30 })).toBe(24);
    expect(commonDenominatorLimit({ ...sheet("7-1", 1), maxCommonDenominator: 20 })).toBe(20);
  });

  describe("Level 5 common denominator caps", () => {
    const limits = (code: string) => {
      const firstPage = 20 * (Number(code.slice(2)) - 1) + 1;
      return Array.from({ length: 10 }, (_, index) => commonDenominatorLimit(sheet(code, firstPage + 2 * index)));
    };
    const expected = [
      ["5-5", [24, 24, 24, 24, 24, 42, 42, 42, 42, 42]],
      ["5-6", [30, 30, 30, 30, 36, 36, 36, 36, 36, 36]],
      ["5-7", [30, 30, 30, 30, 30, 36, 36, 36, 36, 36]],
      ["5-8", [12, 24, 24, 24, 24, 24, 36, 36, 36, 24]],
      ["5-9", [36, 36, 36, 36, 36, 36, 36, 36, 36, 36]],
      ["5-10", [24, 60, 60, 60, 60, 60, 60, 60, 60, 60]],
      ["5-11", [9, 10, 12, 12, 15, 16, 36, 36, 36, 24]],
      ["5-13", [15, 18, 20, 21, 24, 24, 24, 36, 36, 24]],
      ["5-14", [24, 24, 24, 24, 24, 36, 36, 36, 36, 24]],
    ] as const;
    const defaultTopics = ["5-1", "5-2", "5-3", "5-4", "5-12", "5-15", "5-16", "5-17", "5-18", "5-19", "5-20"];

    it.each(defaultTopics)("keeps the workbook cap of 24 throughout topic %s", code => {
      expect(limits(code)).toEqual(Array<number>(10).fill(24));
    });

    it.each(expected)("uses the effective cap for every sheet of topic %s", (code, caps) => {
      expect(limits(code)).toEqual(caps);
    });

    it("raises only sheet 2 of the 5-8 source caps", () => {
      expect(Array.from({ length: 10 }, (_, i) => levelFiveDenominatorCap("5-8", 141 + i * 2, "frac.add")))
        .toEqual([12, 24, 24, 36, 48, 50, 60, 72, 80, 80]);
    });

    it("never lowers the cap mid-topic before the final story sheet", () => {
      for (const code of [...defaultTopics, ...expected.map(([topic]) => topic)]) {
        const practiceCaps = limits(code).slice(0, 9);
        expect(practiceCaps, code).toEqual([...practiceCaps].sort((a, b) => a - b));
      }
    });

    it("admits LCD 24 on 5-4 sheets 8 and 9 and preserves both page 79 caps", () => {
      const face = expressionFace("1/8 + 1/12");
      for (const firstPage of [75, 77]) {
        const source = sheet("5-4", firstPage);
        expect(exerciseProblem(source, source.front, "frac.add", face)).toBeNull();
      }
      expect(commonDenominatorLimit(sheet("5-4", 79))).toBe(24);
      expect(levelFiveDenominatorCap("5-4", 79, "frac.add")).toBe(20);
    });

    it("checks a sum with LCD 60 against both caps and honors a tighter workbook override", () => {
      const face = expressionFace("1/12 + 1/20");
      const opening = sheet("5-10", 181);
      const second = sheet("5-10", 183);
      expect(exerciseProblem(opening, opening.front, "frac.add", face)).toContain("this workbook caps it at 24");
      expect(exerciseProblem(second, second.front, "frac.add", face)).toBeNull();
      expect(commonDenominatorLimit({ ...second, maxCommonDenominator: 30 })).toBe(30);
    });
  });

  it("uses the approved 5-20 sheet 7 and 8 floors without shifting the other stages", () => {
    const floors = Array.from({ length: 10 }, (_, i) => levelFiveDenominatorFloor("5-20", 381 + 2 * i, "frac.add"));
    expect(floors).toEqual([6, 6, 6, 9, 9, 9, 8, 9, 12, 12]);
    const practice = [
      [6, 7, 8, 10, 6, 7, 8, 10, 6, 8, 10, 6, 8, 10],
      [6, 8, 9, 11, 6, 8, 9, 11, 7, 9, 11, 7, 9, 11],
    ];
    expect(practice.map((values, i) => values.filter(value => value >= floors[6 + i]!).length)).toEqual([8, 8]);
    expect(levelFiveDenominatorFloor("5-20", 393, "frac.rewrite")).toBeUndefined();
  });

  describe("a stored Solution on a page of questions", () => {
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
