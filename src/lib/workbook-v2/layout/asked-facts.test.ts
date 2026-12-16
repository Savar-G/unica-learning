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
  ])("reads %s and %s as one fact", (one, other) => {
    expect(shares(one, factsIn(other))).toBe(true);
  });

  it.each([["56 ÷ 7 = 8", "56 ÷ 4 = 14"], ["56 ÷ 7 = 8", "7 × 8 + 1 = 57"], ["1/4 + 1/8", "1/4 + 1/8 + 1/8"], ["1/2 = 4/8", "1/2 = 3/6"], ["2 × 3 = 6", "2 + 4 = 6"]])("keeps %s and %s apart", (one, other) => {
    expect(shares(one, factsIn(other))).toBe(false);
  });

  it("reads brackets, checks, pairs of rewrites and guide boxes", () => {
    expect(shares("59 ÷ 7 = 8 R 3", asks("div.mental-bracket", { dividend: 59, divisor: 8, form: "bracket", parts: 2 }))).toBe(true);
    expect(shares("8 × 7 = 56", asks("div.check", { dividend: 59, divisor: 8 }))).toBe(false);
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
