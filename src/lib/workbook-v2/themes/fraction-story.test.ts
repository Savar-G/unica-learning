import { describe, expect, it } from "vitest";
import { answerPartProblem, matchAnswer } from "../answer-kinds";
import { FieldReader } from "../bank/fields";
import { readQuestion } from "./questions";
import { readStoryExpr, solveStory } from "./fraction-story";

describe("native fractional addition stories", () => {
  it("rewrites unlike bottoms, adds the exact values and simplifies", () => {
    expect(solveStory({ fractionSum: ["1/3", "5/12", "3/4"] }, {})).toEqual({
      ok: true, value: "1 1/2",
      lines: ["1/3 = 4/12", "4/12 + 5/12 = 9/12", "9/12 = 3/4", "3/4 + 3/4 = 6/4", "6/4 = 1 2/4", "1 2/4 = 1 1/2"],
    });
  });

  it("requires the exact math tokens in order and keeps fixed stories separate from variable slots", () => {
    const phrasings = ["plain", "alternate"].map(id => ({
      id, tokens: [{ word: "Add" }, { math: "1/3" }, { word: "and" }, { math: "5/12" }],
    }));
    const question = {
      id: "fraction-story", scenarioKind: "water", slots: {}, unit: "[unit]",
      solver: { fractionSum: ["1/3", "5/12"] }, difficulty: 1, phrasings,
    };
    const valid = new FieldReader();
    expect(readQuestion(valid, question, 0)).not.toBeNull();
    expect(valid.problems).toEqual([]);
    const swapped = structuredClone(question);
    swapped.phrasings[0].tokens[1] = { math: "1/6" };
    const invalid = new FieldReader();
    expect(readQuestion(invalid, swapped, 0)).toBeNull();
    expect(invalid.problems).toEqual([expect.stringContaining("fractional addend in formula order")]);
    expect(readStoryExpr(question.solver, ["amount"]).ok).toBe(false);
    const exactlyOne = {
      ...question,
      solver: { fractionSum: ["1/3", "2/3"] },
      phrasings: phrasings.map(p => ({ ...p, tokens: [...p.tokens.slice(0, 3), { math: "2/3" }] })),
    };
    const singular = new FieldReader();
    expect(readQuestion(singular, exactlyOne, 0)).toBeNull();
    expect(singular.problems).toEqual([expect.stringMatching(/solver: the answer is 1, and the unit beside the answer area is plural/)]);

  });

  it("reads equivalent quantities while preserving the old whole-number marking", () => {
    const amount = { name: "answer", kind: "quantity", value: "2", unit: "litres" } as const;
    const fractional = { ...amount, fractionQuantity: true } as const;
    expect(answerPartProblem({ ...amount, value: "3/4" }, "quantity")).toMatch(/whole-number/);
    expect(answerPartProblem({ ...fractional, value: "3/4" }, "quantity")).toBeNull();
    expect(matchAnswer("4/2 litres", amount)).toBeNull();
    expect(matchAnswer("4/2 litres", fractional)).toMatchObject({ result: "right", note: "whole" });
    expect(matchAnswer("  4/2 LITRES  ", fractional)).toMatchObject({ result: "right", note: "whole" });
    expect(matchAnswer("4/2 metres", fractional)).toBeNull();
    expect(matchAnswer("4/6", { ...fractional, value: "2/3" })).toMatchObject({ result: "right", note: "reduce" });
  });
});
