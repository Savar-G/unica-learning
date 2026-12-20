import { expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { readAffineStory, readAffineStoryEquation, solveAffineStory } from "./affine-story";

it("builds and marks a line rule in the variables printed by the story", () => {
  const raw = { affine: { input: "t", output: "V", starting: { slot: "start" }, rate: { slot: "rate" } } };
  const story = readAffineStory(raw, ["start", "rate"]);
  if (!story) throw new Error("The line story was refused.");
  expect(solveAffineStory(story, { start: 5, rate: 2 })).toEqual({ ok: true, value: "V=2t+5", lines: [] });
  expect(readAffineStoryEquation("2t + 5 = V")).toBe("V=2t+5");
  expect(readAffineStoryEquation("t = 5")).toBeNull();
  const part = { name: "answer", kind: "quantity", quantityFormat: "affine-rule", value: "V=2t+5", unit: "litres" } as const;
  expect(matchAnswer("V = 2t + 5", part)?.result).toBe("right");
  expect(matchAnswer("V = 2t + 6", part)?.result).toBe("wrong");
  expect(matchAnswer("C = 2d + 5", part)?.result).toBe("wrong");
  const at = readAffineStory({ affine: { ...raw.affine, at: { slot: "time" } } }, ["start", "rate", "time"]);
  if (!at) throw new Error("The line story with a specified input was refused.");
  expect(solveAffineStory(at, { start: 5, rate: 2, time: 3 })).toEqual({ ok: true, value: "11", lines: ["2 × 3 + 5 = 11"] });
});
