import { expect, it } from "vitest";
import { tokenText } from "../contract";
import { wordPerimeter } from "./word-perimeter";

it.each([
  ["square", "garden bed", ["2x+1"], "8x+4"],
  ["triangle", "garden patch", ["x+2", "2x+3", "3x+1"], "6x+6"],
  ["quadrilateral", "display panel", ["2x+4", "2x+2", "y+3", "y+2"], "4x+2y+11"],
] as const)("reads every side of the %s perimeter from the printed problem", (form, object, sides, value) => {
  const polygon = { form, object, sides: [...sides] };
  const limits = wordPerimeter.readLimits({ polygons: [polygon] });
  expect(limits.ok).toBe(true);
  const face = wordPerimeter.face(polygon);
  if (face.kind !== "story") throw new Error("Expected a perimeter story");
  const prompt = face.tokens.map(tokenText).join(" ") + "□";
  expect(wordPerimeter.solveAgain([prompt])?.answer.parts[0].value).toBe(value);
  expect(wordPerimeter.solveAgain([prompt.replace("perimeter", "volume")])).toBeNull();
  expect(wordPerimeter.readLimits({ polygons: [{ ...polygon, sides: [] }] }).ok).toBe(false);
});

it("rejects sides that cannot enclose a polygon", () => {
  const polygon = { form: "triangle", object: "flag", sides: ["x+1", "x+1", "4x+3"] };
  expect(wordPerimeter.readLimits({ polygons: [polygon] }).ok).toBe(false);
  expect(wordPerimeter.solveAgain([
    "A triangular flag has sides measuring x+1 cm, x+1 cm and 4x+3 cm. Write a simplified expression for its perimeter in centimetres.□",
  ])).toBeNull();
});
