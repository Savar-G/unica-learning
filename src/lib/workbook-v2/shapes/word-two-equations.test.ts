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
    ["two labelled mixture weights",
      "2 wooden counters and 1 of the plastic counters weigh 15 g. 1 of the wooden counters and 3 plastic counters weigh 30 g. Write an equation for each mix. Find the weight of each kind in grams.",
      ["Wooden counters (g)□", "Plastic counters (g)□"], ["3", "9"]],
    ["the two original sales counts",
      "A stall sold 100 caps and visors last year. Sales of caps rose 20% and sales of visors fell 20%. It sold 96 this year. How many of each did the stall sell last year?",
      ["Caps□", "Visors□"], ["40", "60"]],
    ["the mass removed from a container",
      "A tin and its flour weigh 114 grams. After one half of the flour is used, the tin and the rest weigh 78 grams. Find the weights of the tin and all the flour before any was used.",
      ["Tin (g)□", "Flour (g)□"], ["42", "72"]],
  ] as const)("checks %s from the printed quantities", (_name, prompt, captions, values) => {
    expect(wordTwoEquations.solveAgain([prompt, ...captions])?.answer.parts.map(part => part.value)).toEqual(values);
    expect(wordTwoEquations.solveAgain([prompt, ...[...captions].reverse()])).toBeNull();
  });
});
