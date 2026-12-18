import { expect, it } from "vitest";
import { answersShownInQuestion } from "./fixed-projection-answer-leaks";

it("catches an expected value printed as an equivalent fraction or decimal", () => {
  expect(answersShownInQuestion("x + 3/4 = 5/2, x = 7/4, value = □", "2 1/2")).toEqual(["5/2"]);
  expect(answersShownInQuestion("The runner starts at 2.50 km.", "5/2")).toEqual(["2.50"]);
  expect(answersShownInQuestion("The answer is −3/4.", "-3/4")).toEqual(["-3/4"]);
  expect(answersShownInQuestion("Find the hundredths value.", "hundredths")).toEqual(["hundredths"]);
});

it("does not count a numerator, denominator or substring as the expected answer", () => {
  expect(answersShownInQuestion("x = 7/4. Work out x + 3/4 = □", "2 1/2")).toEqual([]);
  expect(answersShownInQuestion("Work out 3/4 of 14 = □", "4")).toEqual([]);
  expect(answersShownInQuestion("Find the hundredths value.", "tenths")).toEqual([]);
});
