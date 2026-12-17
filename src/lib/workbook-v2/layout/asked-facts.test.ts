import { describe, expect, it } from "vitest";
import { SHAPES } from "../shapes";
import type { BookItem } from "../contract";
import type { DivisionQuestion } from "../shapes/division";
import { askedFacts, factsIn, givesAway } from "./asked-facts";

const asks = (shapeId: string, question: unknown) => { const shape = SHAPES.get(shapeId)!; return askedFacts({ face: shape.face(question), answer: shape.answer(question), question } as unknown as BookItem); };
const shares = (line: string, facts: readonly string[]) => factsIn(line).some(fact => facts.includes(fact));

describe("the facts that a question asks", () => {
  it("joins a division to the swapped form that its shape names, and to both products", () => {
    const { divisors, quotient } = { divisors: [2, 3, 4, 5, 6, 7, 8, 9], quotient: { min: 2, max: 9 } };
    const shape = SHAPES.get("div.fact")!, read = shape.readLimits({ form: "line", order: "mixed", divisors, quotient });
    if (!read.ok) throw new Error(read.problem);
    for (const question of shape.list!(read.limits) as DivisionQuestion[]) {
      const { dividend, divisor } = question, asked = asks("div.fact", question), swapped = shape.swapped!(question, read.limits);
      if (swapped) expect(asks("div.fact", swapped.question)).toEqual(asked);
      expect(shares(`${divisor} × ${dividend / divisor} = ${dividend}`, asked)).toBe(true);
      expect(shares(`${dividend / divisor} × ${divisor} = ${dividend}`, asked)).toBe(true);
      expect(shares(`${dividend + divisor} ÷ ${divisor} = ${dividend / divisor + 1}`, asked)).toBe(false);
    }
  });

  it.each([
    ["59 ÷ 8 = 7 R 3", "59 ÷ 7 = 8 R 3"], ["59 ÷ 8 = 7 R 3", "7 × 8 + 3 = 59"], ["3 × 12 = 36", "36 ÷ 12 = 3"],
    ["1/4 + 3/8 = 5/8", "3/8 + 2/8 = 5/8"], ["1/4 + 3/8 = 5/8", "5/8 - 1/4 = 3/8"], ["2/5 × 4 = 8/5 = 1 3/5", "4 × 2/5 = 1 3/5"],
    ["2/5 × 4 = 1 3/5", "1 3/5 ÷ 4 = 2/5"], ["1 1/4 + 1/4 = 1 1/2", "5/4 + 1/4"], ["2/3 = 8/12", "8⁄12 = 2⁄3"],
    // A mixed number and its improper form.
    ["2/5 × 4 = 8/5 = 1 3/5", "8/5 = 1 3/5"], ["7/10 + 7/10 = 14/10 = 1 4/10 = 1 2/5", "1 4/10 = 14/10"],
  ])("reads %s and %s as one fact", (one, other) => {
    expect(shares(one, factsIn(other))).toBe(true);
  });

  it.each([["56 ÷ 7 = 8", "56 ÷ 4 = 14"], ["56 ÷ 7 = 8", "57 ÷ 7 = 8 R 1"], ["1/4 + 1/8", "1/8 + 1/8 + 1/4"], ["1/2 = 4/8", "1/2 = 3/6"], ["2/5 × 4 = 8/5 = 1 3/5", "8/5 + 1 4/5 = 3 2/5"], ["2 × 3 = 6", "2 + 4 = 6"]])("keeps %s and %s apart", (one, other) => {
    expect(shares(one, factsIn(other))).toBe(false);
  });

  it.each([["1/7 + 2/7 = 3/7", "1/7 + 2/7 + 5/7 = 8/7"], ["3/7 + 5/7", "1/7 + 2/7 + 5/7"], ["7 × 37 = 259", "7 × 37 + 5 = 264"], ["259 ÷ 7 = 37", "37 × 7 + 5"], ["259 + 5 = 264", "7 × 37 + 5"]])("reads %s as a step of the question %s", (step, question) => {
    expect(shares(step, factsIn(question, true))).toBe(true);
    // A Solution that prints the two steps as one line does not print the first result.
    expect(shares(step, factsIn(question))).toBe(false);
  });

  it("asks the first step of a check, of three addends and of a story", () => {
    expect(shares("7 × 37 = 259", asks("div.check", { dividend: 264, divisor: 7 }))).toBe(true);
    const story = { face: { kind: "story" }, answer: { parts: [] }, question: { slots: [], solver: { fractionSum: ["1/7", "2/7", "5/7"] } } } as unknown as BookItem;
    expect(shares("1/7 + 2/7 = 3/7", askedFacts(story))).toBe(true);
  });

  it("asks a mixed number and its improper form as one fact", () => {
    for (const asked of [asks("frac.to-mixed", { top: 8, bottom: 5 }), asks("frac.to-improper", { whole: 1, top: 3, bottom: 5 })]) expect(shares("2/5 × 4 = 8/5 = 1 3/5", asked)).toBe(true);
  });

  const rewrite = (...operands: [number, number][]) => (target: number) => new Set(asks("frac.rewrite", { operands: operands.map(([top, bottom]) => ({ top, bottom })), target }));
  const shows = (equation: string, asked: ReadonlySet<string>) => givesAway({ equation, explanation: "" }, asked);
  it.each([
    ["3/6 = 6/12", [1, 2], 12], ["3/6 = 6/12", [2, 4], 12], ["2/4 = 4/8", [1, 2], 8], ["2/6 = 4/12", [1, 3], 12], ["4/6 = 8/12", [2, 3], 12],
    ["1/5 = 4/20 and 3/6 = 6/12", [1, 2], 12], ["3/6 = 6/12 and 1/5 = 4/20", [2, 4], 12],
    // A pair can keep one of its fractions as it is.
    ["1/3 = 4/12 and 6/12 = 6/12", [1, 2], 12], ["6/12 = 6/12 and 1/3 = 4/12", [2, 4], 12],
  ] as const)("keeps %s off a book that asks %j with %i at the bottom", (equation, [top, bottom], target) => {
    expect(shows(equation, rewrite([top, bottom])(target))).toBe(true);
    expect(shows(equation, rewrite([4, 5], [top, bottom])(target * 5))).toBe(false);
    expect(shows(equation, rewrite([1, 5], [top, bottom])(target))).toBe(true);
  });

  it("allows the same top number over another bottom number", () => {
    expect(shows("1/2 = 4/8", rewrite([1, 3])(12))).toBe(false);
    expect(shows("2/6 = 4/12", rewrite([1, 2])(8))).toBe(false);
    expect(shows("1/3 = 4/12 and 6/12 = 6/12", rewrite([1, 3])(18))).toBe(false);
  });

  it.each([["1 5/8 + 2 5/8"], ["1 5/8 + 5/8"], ["5/8 + 3 5/8 + 1/2"]])("asks the sum of the fraction parts of %s", (question) => {
    expect(shares("5/8 + 5/8 = 10/8 = 1 2/8 = 1 1/4", factsIn(question, true))).toBe(true);
    expect(shares("7/10 + 7/10 = 14/10 = 1 4/10 = 1 2/5", factsIn(question, true))).toBe(false);
  });

  it("asks the difference of the fraction parts only when it needs no borrowing", () => {
    expect(shares("5/8 - 3/8", factsIn("2 5/8 - 1 3/8", true))).toBe(true);
    expect(factsIn("2 1/8 - 1 5/8", true)).toEqual(factsIn("2 1/8 - 1 5/8"));
  });

  it("reads brackets, checks, pairs of rewrites and guide boxes", () => {
    expect(shares("59 ÷ 7 = 8 R 3", asks("div.mental-bracket", { dividend: 59, divisor: 8, form: "bracket", parts: 2 }))).toBe(true);
    expect(shares("8 × 7 = 56", asks("div.check", { dividend: 59, divisor: 8 }))).toBe(true);
    expect(shares("59 ÷ 7 = 8 R 3", asks("div.check", { dividend: 59, divisor: 8 }))).toBe(true);
    const pair = asks("frac.rewrite", { operands: [{ top: 1, bottom: 3 }, { top: 1, bottom: 4 }], target: 12 });
    for (const line of ["1/3 = 4/12", "1/4 = 3/12"]) expect(shares(line, pair)).toBe(true);
    const guided = asks("frac.add-both-guided", { operands: [{ whole: 0, top: 1, bottom: 12 }, { whole: 0, top: 1, bottom: 4 }], guide: "both" });
    for (const line of ["1/4 = 3/12", "1/4 + 1/12 = 1/3"]) expect(shares(line, guided)).toBe(true);
  });

  it("finds a fact in the working as well as in the sum", () => {
    const solution = { equation: "346 × 7 = 2422", explanation: "Ones: 6 × 7 = 42, carry 4. Tens: 4 × 7 + 4 = 32, carry 3. Hundreds: 3 × 7 + 3 = 24." };
    for (const fact of ["42 ÷ 6 = 7", "42 ÷ 7 = 6", "32 ÷ 7 = 4 R 4", "7 × 346"]) expect(givesAway(solution, new Set(factsIn(fact)))).toBe(true);
    expect(givesAway(solution, new Set(factsIn("49 ÷ 7 = 7")))).toBe(false);
  });
});
