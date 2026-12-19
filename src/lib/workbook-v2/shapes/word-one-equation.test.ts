import { expect, it } from "vitest";
import { tokenText } from "../contract";
import { wordOneEquation } from "./word-one-equation";

it.each([["multiply", 24, "8"], ["divide", 8, "24"]] as const)("reads a one-step %s puzzle", (operation, total, value) => {
  const puzzle = { operation, by: 3, change: 0, total };
  expect(wordOneEquation.readLimits({ puzzles: [puzzle] }).ok).toBe(true);
  const face = wordOneEquation.face(puzzle);
  if (face.kind !== "story") throw new Error("Expected a story puzzle");
  const prompt = face.tokens.map(tokenText).join(" ") + "□";
  expect(prompt).not.toMatch(/add|subtract/);
  expect(wordOneEquation.solveAgain([prompt])?.answer.parts[0].value).toBe(value);
  expect(wordOneEquation.readLimits({ puzzles: [{ change: 0, total }] }).ok).toBe(false);
});
