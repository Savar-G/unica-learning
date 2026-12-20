import { expect, it } from "vitest";
import { faceAnswerProblems, printedAnswerKey } from "./printed-answer-keys";

it("compares mixed, improper and decimal values exactly", () => {
  expect(printedAnswerKey(["1 3/11"])).toBe(printedAnswerKey(["14/11"]));
  expect(printedAnswerKey(["1 3/11"])).not.toBe(printedAnswerKey(["13/11"]));
  expect(printedAnswerKey(["1 1/2"])).toBe(printedAnswerKey(["1.50"]));
});

it("finds duplicate complete answers, including the Solution, and consecutive scalar answers", () => {
  const rows = [
    { id: "Solution", answers: ["5"] }, { id: "1", answers: ["5.0"] },
    { id: "2", answers: ["6"] }, { id: "3", answers: ["7"] }, { id: "4", answers: ["8"] },
    { id: "5", answers: ["1", "2"] }, { id: "6", answers: ["1", "3"] },
  ];
  expect(faceAnswerProblems(rows).map(({ rule }) => rule)).toEqual(["duplicate-answer", "answer-run"]);
  expect(faceAnswerProblems(rows.slice(2))).toEqual([]);
});
