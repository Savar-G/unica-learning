import { expect, test } from "vitest";
import { ruleStoryPrompt, readRuleStoryPrompt } from "./rule-story-copy";
import { wordLinearModel } from "./word-rules";

test("the irrigation story keeps fractional intermediate quantities in litres", () => {
  const story = { setup: "irrigation-extra", first: "(5x + 3)/3", second: "(x + 3)/3", relation: "exceeds", gap: 6 } as const;
  const prompt = ruleStoryPrompt(story);
  expect(prompt).toContain("get 6 L more each");
  expect(readRuleStoryPrompt(prompt!)).toEqual(story);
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
