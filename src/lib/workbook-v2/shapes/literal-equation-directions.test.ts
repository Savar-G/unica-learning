import { expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { faceTokenText } from "../contract";
import { questionKey } from "./shape";
import { literalEquation } from "./literal-equation";

it.each([
  ["x-b=a", "x − b = a, x", "a+b"],
  ["a=x-b", "a = x − b, x", "a+b"],
  ["c=x+a", "c = x + a, x", "-a+c"],
])("reads and marks the printed literal equation %s", (equation, prompt, value) => {
  const limits = literalEquation.readLimits({ equations: [equation] });
  expect(limits.ok).toBe(true);
  const face = literalEquation.face({ equation });
  if (face.kind !== "equation") throw new Error("Expected an equation");
  const [printed] = face.tokens;
  if ("blank" in printed) throw new Error("Expected the givens before the answer");
  expect(faceTokenText(printed).replaceAll("-", "−")).toBe(prompt);
  const read = literalEquation.solveAgain([`${prompt}=□`]);
  expect(read?.question).toEqual({ equation });
  const key = read!.answer.parts[0];
  expect(key.value).toBe(value);
  expect(matchAnswer(`x = ${value}`, key)?.result).toBe("right");
  expect(matchAnswer("x = a-b", key)?.result).not.toBe("right");
});

it("does not give reversed copies distinct question identities", () => {
  const first = { equation: "x-b=a" };
  const reversed = { equation: "a=x-b" };
  expect(questionKey(literalEquation, first)).toBe(questionKey(literalEquation, reversed));
  expect(questionKey(literalEquation, first)).not.toBe(questionKey(literalEquation, { equation: "a=x-c" }));
  expect(literalEquation.readLimits({ equations: [first.equation, reversed.equation] }).ok).toBe(false);
});
