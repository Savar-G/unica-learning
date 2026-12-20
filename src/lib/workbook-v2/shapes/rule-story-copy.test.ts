import { expect, test } from "vitest";
import { ruleStoryPrompt, readRuleStoryPrompt } from "./rule-story-copy";
import { wordCombineRules, wordLinearModel } from "./word-rules";

test("the irrigation story keeps fractional intermediate quantities in litres", () => {
  const story = { setup: "irrigation-extra", first: "(5x + 3)/3", second: "(x + 3)/3", relation: "exceeds", gap: 6 } as const;
  const prompt = ruleStoryPrompt(story);
  expect(prompt).toContain("Each bed in the first group gets 6 L more than each bed in the second group.");
  expect(readRuleStoryPrompt(prompt!)).toEqual(story);
  const previous = prompt!.replace("Each bed in the first group gets 6 L more than each bed in the second group.",
    "The first beds get 6 L more each.");
  expect(readRuleStoryPrompt(previous)).toEqual(story);
  expect(wordLinearModel.solveAgain([prompt!, "Model equation□", "Value of x□"])?.answer.parts.map(p => p.value))
    .toEqual(["((5x+3)/3)-((x+3)/3) = 6", "4 1/2"]);
  expect(ruleStoryPrompt({ ...story, relation: "equal" })).toBeNull();
});

test("currency prose prints cents without changing the equation or its answer", () => {
  const story = { setup: "booking-fees", first: "0.5x + 2", second: "0.25x + 7", relation: "equal" } as const;
  const prompt = ruleStoryPrompt(story)!;
  expect(prompt).toContain("$0.50 per hour");
  expect(prompt).toContain("$0.25 per hour");
  expect(readRuleStoryPrompt(prompt)).toEqual(story);
  expect(wordLinearModel.solveAgain([prompt, "Model equation□", "Value of x□"])?.answer.parts.map(part => part.value))
    .toEqual(["0.5x+2 = 0.25x+7", "20"]);
});

test.each([
  [{ setup: "washer-repairs", first: "5(3x)", second: "5(2)", relation: "sum" }, "15x+10"],
  [{ setup: "soil-after-changes", first: "(x + 5)/3", second: "(x - 2)/3", relation: "sum" }, "2/3x+1"],
  [{ setup: "kit-restock", first: "2(x - 4)", second: "9", relation: "sum" }, "2x+1"],
  [{ setup: "two-kit-sizes", first: "2(x - 3)", second: "4(x + 2)", relation: "sum" }, "6x+2"],
  [{ setup: "ribbon-kit-shares", first: "3(x/4)", second: "3(x/6)", relation: "sum" }, "5/4x"],
] as const)("reconstructs the grouped model from the printed story", (story, value) => {
  const prompt = ruleStoryPrompt(story)!;
  expect(readRuleStoryPrompt(prompt)).toEqual(story);
  expect(wordCombineRules.solveAgain([prompt + "□"])?.answer.parts[0].value).toBe(value);
});

test("a ribbon kit takes two shares under one feasible scale", () => {
  const story = { setup: "ribbon-kit-shares", first: "3(x/4)", second: "3(x/6)", relation: "sum" } as const;
  expect(ruleStoryPrompt({ ...story, relation: "difference" })).toBeNull();
  expect(ruleStoryPrompt({ ...story, second: "5(x/6)" })).toBeNull();
  expect(ruleStoryPrompt({ ...story, first: "5(x/4)", second: "5(x/6)" })).toBeNull();
});

test("included-time plans have one equal cost strictly above the included times", () => {
  const story = { setup: "room-included-time", first: "0.75(x - 6)", second: "0.5(x - 3)", relation: "equal" } as const;
  const prompt = ruleStoryPrompt(story)!;
  expect(prompt).toContain("For a booking of x hours, with x greater than 6");
  expect(readRuleStoryPrompt(prompt.replace("x greater than 6", "x greater than 3"))).toBeNull();
  expect(prompt).toContain("$0.50 per hour beyond 3 hours");
  expect(ruleStoryPrompt({ ...story, first: "0.5(x - 3)", second: "0.75(x - 6)" })).toContain("x greater than 6");
  expect(readRuleStoryPrompt("Book a room for x hours, more than both included times. Plan A bills $0.75 per hour beyond 6 hours. Plan B bills $0.50 per hour beyond 3 hours. Write an equation for equal costs and find x.")).toEqual(story);
  expect(wordLinearModel.solveAgain([prompt, "Model equation□", "Value of x□"])?.answer.parts.map(p => p.value))
    .toEqual(["0.75(x-6) = 0.5(x-3)", "12"]);
  expect(ruleStoryPrompt({ ...story, first: "0.75(x - 2)" })).toBeNull();
  expect(ruleStoryPrompt({ ...story, first: "0.5(x - 6)" })).toBeNull();
  expect(ruleStoryPrompt({ ...story, first: "0.75(x - 3)" })).toBeNull();
  expect(readRuleStoryPrompt(prompt.replace("beyond 6 hours", "beyond 2 hours"))).toBeNull();
});

test("included time can be compared with a fixed fee plus hourly rate", () => {
  const story = { setup: "skate-included-time", first: "0.65(x - 2)", second: "0.25x + 1", relation: "equal" } as const;
  const prompt = ruleStoryPrompt(story)!;
  expect(prompt).toContain("x greater than 2");
  expect(wordLinearModel.solveAgain([prompt, "Model equation□", "Value of x□"])?.answer.parts.map(p => p.value))
    .toEqual(["0.65(x-2) = 0.25x+1", "5 3/4"]);
  expect(ruleStoryPrompt({ ...story, first: "0.2(x - 2)" })).toBeNull();
});

test("the new groups keep each loose amount local and each changed share positive", () => {
  const washers = { setup: "washer-repairs", first: "5(3x)", second: "5(2)", relation: "sum" } as const;
  const soil = { setup: "soil-after-changes", first: "(x + 5)/3", second: "(x - 2)/3", relation: "sum" } as const;
  expect(ruleStoryPrompt(washers)).toContain("Add 2 loose washers per repair");
  expect(ruleStoryPrompt({ ...washers, second: "2" })).toBeNull();
  expect(ruleStoryPrompt(soil)).toContain("Use x greater than 2");
  expect(ruleStoryPrompt({ ...soil, second: "(x + 2)/3" })).toBeNull();
  expect(ruleStoryPrompt({ ...soil, second: "(x - 2)/1" })).toBeNull();
});
