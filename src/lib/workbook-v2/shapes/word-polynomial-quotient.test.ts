import { expect, it } from "vitest";
import { tokenText } from "../contract";
import { wordPolynomialQuotient } from "./word-polynomial-quotient";

it.each([
  ["rectangle-length", "mat", "Write its length"],
  ["packing", "buttons", "Write the number of boxes"],
] as const)("reads the givens and requested quantity for %s", (form, object, direction) => {
  const story = { form, object, total: "6x^2+12x", divisor: "3x" };
  expect(wordPolynomialQuotient.readLimits({ stories: [story] }).ok).toBe(true);
  const face = wordPolynomialQuotient.face(story);
  if (face.kind !== "story") throw new Error("Expected a division story");
  const printed = face.tokens.map(tokenText).join(" ") + "□";
  expect(printed).toContain(direction);
  const read = wordPolynomialQuotient.solveAgain([printed]);
  expect(read?.question).toEqual(story);
  expect(read?.answer.parts[0].value).toBe("2x+4");
  expect(wordPolynomialQuotient.solveAgain([printed.replace(direction, "Write the given number")])).toBeNull();
});
