import { expect, test } from "vitest";
import { expressionFace } from "../shapes/fraction";
import { practiceCopiesSolution, practiceVariety } from "./practice-variety";

test("reports every pair, including separated prompts and changed denominators", () => {
  expect(practiceVariety(["3/5 + 1/7", "2/9 + 5/6", "3/5 + 11/24", "3/5 + 1/9"]))
    .toEqual(expect.arrayContaining([
      { rule: "near-duplicate", questions: [1, 3] },
      { rule: "near-duplicate", questions: [1, 4] },
      { rule: "near-duplicate", questions: [3, 4] },
      { rule: "repeated-starter", questions: [1, 3, 4] },
    ]));
});

test("compares exact values and detects an exact fractional counting sequence", () => {
  expect(practiceVariety(["0.2 + 7", "3/4 + 12", "0.20 + 6"]))
    .toContainEqual({ rule: "equivalent-notation", questions: [1, 3] });
  expect(practiceVariety(["8/3", "11/3", "14/3"]))
    .toContainEqual({ rule: "counting-pattern", questions: [1, 2, 3] });
  expect(practiceVariety(["3/5 + 2/7", "4/9 + 5/6", "11/12 + 2/5"])).toEqual([]);
});

test("checks signed values and treats the origin as a reference point", () => {
  expect(practiceVariety(["-1/2 + 3", "-0.50 + 4"])).toContainEqual({ rule: "equivalent-notation", questions: [1, 2] });
  expect(practiceVariety(["-1/2 + 3", "0.50 + 4"])).toEqual([]);
  expect(practiceVariety(["3 to the left of 0", "8 to the right of 0", "6 to the left of 0"])).toEqual([]);
});

test("keeps both worked number-line calculations out of the practice", () => {
  const example = { equation: "-4 + 7 = 3, 2 - 6 = -4", explanation: "Move left or right.", numberLine: true as const };
  expect(practiceCopiesSolution(expressionFace("(-4) + 7"), example)).toBe(true);
  expect(practiceCopiesSolution(expressionFace("2 - 6"), example)).toBe(true);
  expect(practiceCopiesSolution(expressionFace("(-5) + 7"), example)).toBe(false);
});
