import { expect, it } from "vitest";
import { wordCountAndTotal } from "./word-count-and-total";

it.each([
  ["riveting kit", "In the riveting kit", "short rivets", "long rivets", 15, 77, 3, 7],
  ["coat rack tray", "In the tray by the coat rack", "small hooks", "large hooks", 13, 64, 3, 8],
  ["supply bin", "In the supply bin", "small hooks", "large hooks", 9, 57, 3, 8],
] as const)("prints and reads the location of the %s", (setting, opening, first, second, count, total, firstWeight, secondWeight) => {
  const story = { setting, first, second, count, total, firstWeight, secondWeight };
  const face = wordCountAndTotal.face(story);
  if (face.kind !== "fields") throw new Error("A count and weight story needs two answer fields.");
  const { prompt, rows } = face;
  const labels = rows.map(row => row.label + "□");
  const expected = { question: story, answer: wordCountAndTotal.answer(story) };
  expect(prompt.startsWith(`${opening}, ${count} items weigh ${total} g altogether.`)).toBe(true);
  expect(wordCountAndTotal.solveAgain([prompt, ...labels])).toEqual(expected);
  expect(wordCountAndTotal.solveAgain([prompt.replace(opening, `At the ${setting}`), ...labels])).toEqual(expected);
});
