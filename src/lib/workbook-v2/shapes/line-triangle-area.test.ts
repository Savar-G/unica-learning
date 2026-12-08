import { expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { lineTriangleArea } from "./line-triangle-area";

it.each([
  { slope: 1, base: 2, area: 1 },
  { slope: 2, base: 6, area: 12 },
])("marks $area with or without the unit printed in the prompt", ({ slope, base, area }) => {
  const question = { slope, base };
  const face = lineTriangleArea.face(question);
  if (face.kind !== "equation") throw new Error("Expected an equation face");
  const [prompt] = face.tokens;
  if (!prompt || !("text" in prompt)) throw new Error("Expected a text prompt");
  const printedUnit = /^Area \(([^)]+)\)/.exec(prompt.text)?.[1];
  expect(printedUnit).toBe("sq units");

  const [part] = lineTriangleArea.answer(question).parts;
  expect(matchAnswer(String(area), part)?.result).toBe("right");
  expect(matchAnswer(`${area} ${printedUnit}`, part)?.result).toBe("right");
  expect(matchAnswer(`${area + 1} ${printedUnit}`, part)?.result).toBe("wrong");
});
