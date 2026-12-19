import { expect, it } from "vitest";
import { tokenText } from "../contract";
import { wordMonomialMeasure } from "./word-monomial-measure";

it("reads a rectangular prism as a volume with three factors", () => {
  const prism = { object: "wooden tray", length: 2, width: 2, height: 3 };
  expect(wordMonomialMeasure.readLimits({ figures: [prism] }).ok).toBe(true);
  const face = wordMonomialMeasure.face(prism);
  if (face.kind !== "story") throw new Error("Expected a measurement story");
  const prompt = face.tokens.map(tokenText).join(" ") + "□";
  expect(prompt).toContain("volume in cubic centimetres");
  const result = wordMonomialMeasure.solveAgain([prompt]);
  expect(result?.question).toEqual(prism);
  expect(result?.answer.parts[0].value).toBe("12x^3");
  expect(wordMonomialMeasure.solveAgain([prompt.replace("cubic", "square")])).toBeNull();
  expect(wordMonomialMeasure.readLimits({ figures: [{ ...prism, height: 1 }] }).ok).toBe(false);
});
