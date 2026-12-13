import { describe, expect, it } from "vitest";
import { wordTwoEquations } from "./word-two-equations";

describe("printed two-quantity facts", () => {
  it.each([
    ["two exact orders",
      "Two orders had the same counts of prints and bookmarks. One cost $16.75 at $2.25 and $1.10 each. The other cost $17.50 at $1.50 and $2.00 each. Find the counts.",
      ["Prints□", "Bookmarks□"], ["5", "5"]],
    ["a ratio before new items arrived",
      "There were 2/3 as many beads as clips. Then 2 beads and 3 clips arrived, making 15 in all. Find the original counts.",
      ["Beads□", "Clips□"], ["4", "6"]],
    ["the mass removed from a container",
      "A tin and its flour weigh 114 grams. After one half of the flour is used, the tin and the rest weigh 78 grams. Find the weights of the tin and all the flour before any was used.",
      ["Tin (g)□", "Flour (g)□"], ["42", "72"]],
  ] as const)("checks %s from the printed quantities", (_name, prompt, captions, values) => {
    expect(wordTwoEquations.solveAgain([prompt, ...captions])?.answer.parts.map(part => part.value)).toEqual(values);
    expect(wordTwoEquations.solveAgain([prompt, ...[...captions].reverse()])).toBeNull();
  });
});
