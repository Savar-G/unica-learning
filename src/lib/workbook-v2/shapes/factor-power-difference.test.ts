import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { factorPowerDifference } from "./factor-power-difference";

describe("factoring a difference of fourth powers", () => {
  const answer = factorPowerDifference.answer({ expression: "(2x+2)^4-16" }).parts[0];

  it("requires the square difference inside the first factor to split", () => {
    expect(matchAnswer("16x(x+2)(x^2+2x+2)", answer)?.result).toBe("right");
    expect(matchAnswer("(x^2+2x+2) × (2+x) × 16x", answer)?.result).toBe("right");
    expect(matchAnswer("(4x^2+8x)(4x^2+8x+8)", answer)?.result).toBe("wrong");
    expect(matchAnswer("(32/2)x(x+2)(x^2+2x+2)", answer)).toMatchObject({ result: "right", note: "reduce" });
  });
});
