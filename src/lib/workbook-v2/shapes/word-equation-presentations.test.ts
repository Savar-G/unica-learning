import { expect, it } from "vitest";
import { tokenText } from "../contract";
import { wordExpression } from "./word-expression";
import { wordOneEquation } from "./word-one-equation";
import { wordSentenceEquation } from "./word-sentence-equation";

it.each([
  [{ operation: "divide", by: 3, change: 2, total: 11, presentation: "comparison" }, "less than 11", "27"],
  [{ operation: "divide", by: 2, change: -3, total: 10, presentation: "adjust-first" }, "subtract 3 from x", "23"],
  [{ operation: "divide", by: 4, change: 7, total: 19, presentation: "adjust-first" }, "add 7 to x", "69"],
] as const)("reads the original number from the printed givens %j", (question, clue, answer) => {
  expect(wordOneEquation.readLimits({ puzzles: [question] }).ok).toBe(true);
  const face = wordOneEquation.face(question);
  if (face.kind !== "story") throw Error("Expected a one-equation story");
  const printed = face.tokens.map(tokenText).join(" ") + "□";
  expect(printed).toContain(clue);
  expect(wordOneEquation.solveAgain([printed])?.question).toEqual(question);
  expect(wordOneEquation.solveAgain([printed])?.answer.parts[0].value).toBe(answer);
});

it("rejects mismatched operation wording and duplicate equation presentations", () => {
  expect(wordOneEquation.solveAgain(["I subtract 3 to x, then divide by 2. The result is 10. What is x?□"])).toBeNull();
  const direct = { operation: "divide", by: 3, change: 2, total: 11 };
  expect(wordOneEquation.readLimits({ puzzles: [direct, { ...direct, presentation: "comparison" }] }).ok).toBe(false);
});

it("preserves the sign when using the comparison in reverse", () => {
  const question = { changes: [17, -2] as [number, number], presentation: "reverse-first" } as const;
  const face = wordExpression.face(question);
  if (face.kind !== "story") throw Error("Expected an expression story");
  const printed = face.tokens.map(tokenText).join(" ") + "□";
  expect(printed).toContain("It has 17 fewer cards than the blue box.");
  expect(wordExpression.solveAgain([printed])?.question).toEqual(question);
  expect(wordExpression.solveAgain([printed])?.answer.parts[0].value).toBe("x+15");
  expect(wordExpression.solveAgain([printed.replace("the green box as", "the red box as")])).toBeNull();
});

it("reads an adjustment before multiplication in a sentence", () => {
  const question = { sentence: "Add 2 to a number, then multiply by 4. The result is -20. What is the number?" };
  const face = wordSentenceEquation.face(question);
  if (face.kind !== "story") throw Error("Expected a sentence equation");
  const printed = face.tokens.map(tokenText).join(" ") + "□";
  expect(wordSentenceEquation.solveAgain([printed])?.answer.parts[0].value).toBe("-7");
  expect(wordSentenceEquation.solveAgain([printed.replace("-20", "-19")])).toBeNull();
});
