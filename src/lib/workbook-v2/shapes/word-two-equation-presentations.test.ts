import { expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { wordTwoEquations } from "./word-two-equations";

const cases = [
  ["There are 16 totes and baskets in all. After pairing one of each, 8 totes remain. Find the counts.", [12, 4], "x - y = 8"],
  ["There are 19 novels and journals in all. After donating 5 novels, the counts match. Find the original counts.", [12, 7], "x - y = 5"],
  ["The wood tray and steel tray held 26 items in all. Remove 6 from the wood tray and 4 from the steel tray. The counts match. Find the original counts.", [14, 12], "x - 6 = y - 4"],
  ["The wide tub and round tub held 30 items in all. Add 6 to the wide tub and it holds twice as many as the round tub. Find the original counts.", [18, 12], "x + 6 = 2y"],
  ["There are 36 clay bowls and glass jars in all. Divide the glass jars into 5 equal groups. The number of clay bowls matches one group. Find the counts.", [6, 30], "x = 1/5 × y"],
  ["There are 25 maple trees and fir trees in all. For every 2 maple trees there are 3 fir trees. Find the counts.", [10, 15], "x = 2/3 × y"],
  ["There are 42 buttons and cards in all. Put 4 buttons with each of the cards. This leaves 2 buttons. Find the counts.", [34, 8], "x = 4y + 2"],
  ["There are 19 badges and bags in all. To put 2 badges in each of the bags, you need 2 more badges. Find the counts by substitution.", [12, 7], "x = 2y - 2"],
] as const;

it.each(cases)("recovers the two equations and marks the original counts from %s", (prompt, values, equation) => {
  const question = { prompt };
  expect(wordTwoEquations.readLimits({ prompts: [prompt] }).ok).toBe(true);
  const face = wordTwoEquations.face(question);
  if (face.kind !== "fields") throw Error("Expected answers for both quantities");
  const givens = [face.prompt, ...face.rows.map(row => row.label + "□")];
  const read = wordTwoEquations.solveAgain(givens);
  expect(read?.answer).toEqual(wordTwoEquations.answer(question));
  expect(read?.answer.parts.map(part => Number(part.value))).toEqual(values);
  expect(wordTwoEquations.steps(question).map(step => step.text)).toContain(equation);
  for (const part of read!.answer.parts) {
    expect(matchAnswer(part.value, part)?.result).toBe("right");
    expect(matchAnswer("0", part)?.result).not.toBe("right");
  }
});

it("rejects ambiguous pairing and removals that exceed the original stock", () => {
  const paired = cases[0][0].replace("8 totes remain", "8 items remain");
  const removed = cases[2][0].replace("Remove 6", "Remove 16").replace("and 4 from", "and 14 from");
  const invalidCounts = cases[4][0].replace("36 clay bowls", "37 clay bowls");
  for (const prompt of [paired, removed, invalidCounts]) {
    expect(wordTwoEquations.readLimits({ prompts: [prompt] }).ok).toBe(false);
  }
  expect(wordTwoEquations.solveAgain([paired, "Totes□", "Baskets□"])).toBeNull();
  expect(wordTwoEquations.solveAgain([removed, "Wood tray□", "Steel tray□"])).toBeNull();
  expect(wordTwoEquations.solveAgain([invalidCounts, "Clay bowls□", "Glass jars□"])).toBeNull();
});
