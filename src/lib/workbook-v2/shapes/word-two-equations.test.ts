import { describe, expect, it } from "vitest";
import { wordTwoEquations } from "./word-two-equations";

describe("printed two-quantity facts", () => {
  it.each([
    ["There are 17 baskets and planters altogether. There are 5 more baskets than planters. How many are there of each kind?",
      "Add: 2x=22, so x = 11", "Substitute x = 11 into (1) to get y = 6."],
    ["2 pink beads and 3 of the ivory beads weigh 33 g. 4 of the pink beads and 5 ivory beads weigh 59 g. Find each item's weight.",
      "Subtract: y = 7", "Substitute y = 7 into (1) to get x = 6."],
    ["The wide tub and round tub held 22 items altogether. Move 2 from the wide tub to the round tub and their counts match. Find the original counts.",
      "Add: 2x=26, so x = 13", "Substitute x = 13 into (1) to get y = 9."],
    ["There are 21 red flags and blue flags in all. There are 2/5 as many red flags as blue flags. Find the counts.",
      "Substitute: (2/5 × y) + y = 21; (7/5)y = 21, so y = 15.", "Put y = 15 into (2) to get x = 6."],
    ["There are 18 red flags and blue flags altogether. The number of red flags is 3 times the number of blue flags, plus 2. Find the counts.",
      "Substitute: (3y + 2) + y = 18; 4y = 16, so y = 4.", "Put y = 4 into (2) to get x = 14."],
  ])("works through the required method after writing the equations for %s", (prompt, calculation, secondValue) => {
    const steps = wordTwoEquations.workedSteps!({ prompt }).map(step => step.text);
    expect(steps.slice(2, -2)).toContain(calculation);
    expect(steps.at(-2)).toBe(secondValue);
  });

  it("counts the items inside containers, keeping the answer labels for marking", () => {
    const prompt = "The wide tub and round tub held 22 items altogether. Move 2 from the wide tub to the round tub and their counts match. Find the original counts.";
    const steps = wordTwoEquations.workedSteps!({ prompt }).map(step => step.text);
    expect(steps[0]).toBe("Let x count items in the wide tub and y count items in the round tub.");
    expect(steps.at(-1)).toBe("There were 13 items in the wide tub and 9 in the round tub at first.");
    expect(wordTwoEquations.answer({ prompt }).parts).toEqual([
      { name: "blank-1", kind: "quantity", value: "13", unit: "wide tub" },
      { name: "blank-2", kind: "quantity", value: "9", unit: "round tub" },
    ]);
  });

  it.each([
    ["two exact orders",
      "The same bunch of prints and bookmarks was priced at two shops. At the first shop, prints cost $2.25 each and bookmarks cost $1.10 each, for $16.75 in all. At the second shop, prints cost $1.50 each and bookmarks cost $2.00 each, for $17.50 in all. How many prints and how many bookmarks are in the bunch?",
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
