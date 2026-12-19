import { expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { wordTwoEquations } from "./word-two-equations";
import { wordReversedDigits } from "./word-reversed-digits";
import { wordTwoSpeeds } from "./word-two-speeds";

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

it.each([
  ["A can and its rice weigh 209 grams. With one third of the rice left, they weigh 127 grams. Find the original weights of the can and the rice.", ["86", "123"]],
  ["A shop has 148 card packs and stickers. It displays 50% of the card packs and 25% of the stickers. The other 95 items are in storage. Find the original counts.", ["64", "84"]],
  ["A stall sold 100 caps and visors last year. Sales of caps rose 20% and sales of visors fell 20%. It sold 4 fewer items this year. Find last year's counts.", ["40", "60"]],
  ["Mix A has 2 rubber beads and 1 of the wood beads. It weighs 26 g. Mix B has 1 and 4 respectively. Mix B weighs 29 g more than A. Write an equation for each mix. Find the weight of each kind in grams.", ["7", "12"]],
] as const)("recovers both integer answers from the alternate givens in %s", (prompt, expected) => {
  const question = { prompt };
  const face = wordTwoEquations.face(question);
  if (face.kind !== "fields") throw Error("Expected two answer fields");
  const read = wordTwoEquations.solveAgain([prompt, ...face.rows.map(row => row.label + "□")]);
  expect(read?.answer.parts.map(part => part.value)).toEqual(expected);
  expect(read?.answer).toEqual(wordTwoEquations.answer(question));
});

it("uses the sum of a number and its reversal without giving either digit away", () => {
  const question = { object: "library card", sum: 12, difference: 18, combinedTotal: true } as const;
  const face = wordReversedDigits.face(question);
  if (face.kind !== "fields") throw Error("Expected digit fields");
  const labels = face.rows.map(row => row.label + "□");
  expect(face.prompt).toContain("its reversal add to 132");
  expect(wordReversedDigits.solveAgain([face.prompt, ...labels])?.answer.parts.map(part => part.value)).toEqual(["5", "7"]);
  expect(wordReversedDigits.solveAgain([face.prompt.replace("132", "133"), ...labels])).toBeNull();
});

it("recovers both journey times from two route distances and the total duration", () => {
  const question = { route: "forest route", firstSpeed: 4, secondSpeed: 12, hours: 5, distance: 36, markerDistance: 11 };
  const face = wordTwoSpeeds.face(question);
  if (face.kind !== "fields") throw Error("Expected both duration fields");
  const labels = face.rows.map(row => row.label + "□");
  expect(face.prompt).toContain("11 km marker and go 25 km farther");
  expect(wordTwoSpeeds.solveAgain([face.prompt, ...labels])?.answer.parts.map(part => part.value)).toEqual(["3", "2"]);
  expect(wordTwoSpeeds.solveAgain([face.prompt.replace("25 km farther", "0 km farther"), ...labels])).toBeNull();
  expect(wordTwoSpeeds.solveAgain([face.prompt.replace("25 km farther", "26 km farther"), ...labels])).toBeNull();
});
