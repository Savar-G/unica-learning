import { expect, it } from "vitest";
import { answerLeaksForShape, answersShownInQuestion, isNearDuplicatePrompt, wholeNumberGroups } from "./fixed-projection-answer-leaks";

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

it("permits a different answer representation and nested LCM recall", () => {
  expect(answerLeaksForShape("3/4=□", "0.75", "decimal.from-fraction")).toEqual([]);
  expect(answerLeaksForShape("0.75=□", "0.75", "decimal.from-fraction")).toEqual(["0.75"]);
  expect(answerLeaksForShape("20/8=□", "5/2", "frac.reduce")).toEqual([]);
  expect(answerLeaksForShape("5/2=□", "5/2", "frac.reduce")).toEqual(["5/2"]);
  expect(answerLeaksForShape("LCM(2,4,12)=□", "12", "lcm.three")).toEqual([]);
  expect(answerLeaksForShape("12 + 1 − 1=□", "12", "frac.expression")).toEqual(["12"]);
});

it("identifies a single changed terminal digit in an adjacent prompt", () => {
  expect(isNearDuplicatePrompt("Place of last digit in 2.125", "Place of last digit in 2.126")).toBe(true);
  expect(isNearDuplicatePrompt("Place of last digit in 2.125", "Place of last digit in 3.125")).toBe(false);
  expect(isNearDuplicatePrompt("2/3 + 1/5 = □", "2/3 + 1/7 = □")).toBe(true);
  expect(isNearDuplicatePrompt("2/3 + 1/5 = □", "2/3 + 2/7 = □")).toBe(false);
  expect(isNearDuplicatePrompt("x = 5/3. Work out x + 3/4=□", "x = 7/3. Work out x + 3/4=□")).toBe(false);
});

it("reports whole-valued numeric groups, including nested groups, without rounding", () => {
  expect(wholeNumberGroups("((1/2 + 1/2) ÷ (1/4 + 1/4)) + (3/4 - 1/4) = □"))
    .toEqual([{ group: "1/2 + 1/2", value: "1" }, { group: "(1/2 + 1/2) ÷ (1/4 + 1/4)", value: "2" }]);
  expect(wholeNumberGroups("LCM(2, 3, 6), x + (3/4 + 1/2499)")).toEqual([]);
});
