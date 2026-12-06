import { expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { intersectionArea } from "./intersection-measurements";

it.each([
  { height: 1, area: 1 },
  { height: 9, area: 27 },
])("marks $area with or without the unit printed in the prompt", ({ height, area }) => {
  const face = intersectionArea.face(height);
  if (face.kind !== "equation") throw new Error("Expected an equation face");
  const [prompt] = face.tokens;
  if (!prompt || !("text" in prompt)) throw new Error("Expected a text prompt");
  const printedUnit = /^Triangle\(([^)]+)\)/.exec(prompt.text)?.[1];
  expect(printedUnit).toBe("sq units");

  const [part] = intersectionArea.answer(height).parts;
  expect(matchAnswer(String(area), part)?.result).toBe("right");
  expect(matchAnswer(`${area} ${printedUnit}`, part)?.result).toBe("right");
  expect(matchAnswer(`${area + 1} ${printedUnit}`, part)?.result).toBe("wrong");
});
