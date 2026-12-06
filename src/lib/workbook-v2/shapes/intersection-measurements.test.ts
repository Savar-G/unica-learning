import { expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { intersectionArea, intersectionDistance } from "./intersection-measurements";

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

it.each([
  "Crossing distance: x^2, 2x+2=□",
  "Crossing distance: x^2, 1x+2=□",
  "Crossing distance: x^2, 5=□",
  "y=x+4, y=4-x; origin distance=□",
  "y=x+1, y=3-x; origin distance=□",
])("refuses distance outside the printed question space: %s", row => {
  expect(intersectionDistance.solveAgain([row])).toBeNull();
});

it.each([
  "Triangle(sq units) y=x^2=5,(0,0)=□",
  "Triangle(sq units) y=x^2=16,(0,0)=□",
  "Triangle(cubic units) y=x^2=9,(0,0)=□",
])("refuses area outside the printed question space: %s", row => {
  expect(intersectionArea.solveAgain([row])).toBeNull();
});
