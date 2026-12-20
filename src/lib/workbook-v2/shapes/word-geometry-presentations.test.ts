import { expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { tokenText } from "../contract";
import { wordFactoredMeasure } from "./word-factored-measure";
import { wordPolynomialMeasure } from "./word-polynomial-measure";
import { wordPolynomialQuotient } from "./word-polynomial-quotient";

it.each([
  [{ form: "rectangle", sides: ["x+4", "x+1"], presentation: "longer-side" }, "3 cm longer", "x^2+5x+4"],
  [{ form: "rectangle", sides: ["x+2", "2x+2"], presentation: "joined-strips" }, "side by side", "2x^2+6x+4"],
  [{ form: "square", sides: ["x+4"], presentation: "shorter-side" }, "side length is 1 cm less", "x^2+8x+16"],
  [{ form: "square", sides: ["x+3"], presentation: "split-side" }, "lengths x cm and 3 cm", "x^2+6x+9"],
] as const)("recovers the positive dimensions from the printed expansion story %j", (part, wording, expected) => {
  const figure = { ...part, object: "paper panel", sides: [...part.sides] };
  expect(wordPolynomialMeasure.readLimits({ figures: [figure] }).ok).toBe(true);
  const face = wordPolynomialMeasure.face(figure);
  if (face.kind !== "story") throw new Error("Expected a geometry story");
  const prompt = face.tokens.map(tokenText).join(" ") + "□";
  expect(prompt).toContain(wording);
  expect(wordPolynomialMeasure.solveAgain([prompt])).toEqual({
    question: figure, answer: { parts: [{ name: "answer", kind: "simplified-expression", value: expected }] },
  });
  if (part.presentation === "shorter-side") {
    const oldPrompt = prompt.replace(
      "has side x+5 cm. It is trimmed to a smaller square whose side length is 1 cm less",
      "with side x+5 cm is trimmed to a square 1 cm shorter on each side",
    );
    expect(wordPolynomialMeasure.solveAgain([oldPrompt])).toEqual(wordPolynomialMeasure.solveAgain([prompt]));
  }
  expect(wordPolynomialMeasure.solveAgain([prompt.replace("square centimetres", "centimetres")])).toBeNull();
});

it.each([
  [{ form: "rectangle-width", length: "x+1", expression: "2x^2+7x+5", presentation: "known-width" }, "find its length", "2x+5"],
  [{ form: "factor-area", expression: "x^2-36", presentation: "square-cutout" }, "at least 10", "(x-6)(x+6)"],
  [{ form: "factor-area", expression: "x^2-4", presentation: "square-area-difference" }, "difference in area", "(x-2)(x+2)"],
  [{ form: "factor-area", expression: "3x^2+7x+2", presentation: "trinomial-sections" }, "Factor the total area", "(3x+1)(x+2)"],
  [{ form: "bracket-area", expression: "2(x+2)^2+5(x+2)", presentation: "area-sections" }, "two sections", "(x+2)(2x+9)"],
  [{ form: "bracket-area", expression: "2(x+1)^2-(x+1)", presentation: "area-removal" }, "is removed", "(x+1)(2x+1)"],
  [{ form: "substitution-area", expression: "(x+3)^2+8(x+3)+16", presentation: "square-border" }, "a border of", "(x+7)^2"],
  [{ form: "substitution-area", expression: "(x+1)^2+2(x+1)+1", presentation: "square-pieces" }, "for both strips", "(x+2)^2"],
] as const)("recovers and marks the required result from the printed factoring story %j", (part, wording, expected) => {
  const figure = { ...part, object: "wood panel" };
  expect(wordFactoredMeasure.readLimits({ figures: [figure] }).ok).toBe(true);
  const face = wordFactoredMeasure.face(figure);
  if (face.kind !== "story") throw new Error("Expected a geometry story");
  const prompt = face.tokens.map(tokenText).join(" ") + "□";
  expect(prompt).toContain(wording);
  expect(wordFactoredMeasure.solveAgain([prompt])).toEqual({ question: figure, answer: wordFactoredMeasure.answer(figure) });
  const key = wordFactoredMeasure.solveAgain([prompt])!.answer.parts[0];
  expect(key.value).toBe(expected);
  expect(matchAnswer(expected, key)?.result).toBe("right");
  expect(matchAnswer("x", key)?.result).not.toBe("right");
});

it("rejects invalid geometry, missing domain bounds and duplicate measurements in alternate wording", () => {
  const cutout = { form: "factor-area", expression: "x^2-36", object: "cork panel", presentation: "square-cutout" } as const;
  const { presentation, ...direct } = cutout;
  expect(wordFactoredMeasure.readLimits({ figures: [direct, cutout] }).ok).toBe(false);
  expect(wordFactoredMeasure.readLimits({ figures: [{ ...cutout, expression: "x^2-100" }] }).ok).toBe(false);
  expect(wordFactoredMeasure.readLimits({ figures: [{
    form: "bracket-area", object: "wood panel", expression: "2(x+1)^2-5(x+1)", presentation: "area-removal",
  }] }).ok).toBe(false);
  expect(wordFactoredMeasure.readLimits({ figures: [{
    form: "substitution-area", object: "desk mat", expression: "(x+2)^2+5(x+2)+6", presentation: "square-border",
  }] }).ok).toBe(false);
  const face = wordFactoredMeasure.face(cutout);
  if (face.kind !== "story") throw new Error("Expected a geometry story");
  const prompt = face.tokens.map(tokenText).join(" ") + "□";
  expect(wordFactoredMeasure.solveAgain([prompt.replace(" Assume x is at least 10.", "")])).toBeNull();
  expect(wordPolynomialMeasure.readLimits({ figures: [{
    form: "rectangle", object: "board", sides: ["x+2", "2x+1"], presentation: "joined-strips",
  }] }).ok).toBe(false);
});

it("recovers one strip width from the whole area, the full side and the number of strips", () => {
  const story = { form: "strip-width", object: "seed tray", total: "8x^2+12x", divisor: "2x", strips: 2 } as const;
  const face = wordPolynomialQuotient.face(story);
  if (face.kind !== "story") throw new Error("Expected a common-factor story");
  const printed = face.tokens.map(tokenText).join(" ") + "□";
  expect(printed).toContain("2 identical strips side by side. Each runs the full length.");
  const read = wordPolynomialQuotient.solveAgain([printed]);
  expect(read?.question).toEqual(story);
  expect(read?.answer.parts[0].value).toBe("2x+3");
  for (const x of [1, 2, 3]) {
    expect((2 * x + 3) * (2 * x) * story.strips).toBe(8 * x * x + 12 * x);
  }
  expect(wordPolynomialQuotient.solveAgain([printed.replace(" Each runs the full length.", "")])).toBeNull();
  expect(wordPolynomialQuotient.readLimits({ stories: [{ ...story, strips: 3 }] }).ok).toBe(false);
  expect(wordPolynomialQuotient.readLimits({ stories: [
    story, { form: "rectangle", object: story.object, total: story.total, divisor: "4x" },
  ] }).ok).toBe(false);
});
