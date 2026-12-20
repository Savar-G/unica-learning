import { describe, expect, it } from "vitest";
import { checkPinNumbers, type PrintedPin } from "./level-eight-pin-numbers";

function findings(...pins: PrintedPin[]) {
  const rules: string[] = [];
  checkPinNumbers(pins, undefined, rule => rules.push(rule));
  return rules;
}

const pin = (slot: string, prompt: string, answers: string[] = []): PrintedPin => ({ slot, prompt, answers });

describe("printed pin checks", () => {
  it("checks shared groups, whole equations and three-given shells", () => {
    for (const [first, second] of [
      ["(1/2 − 1/3)(−3/4 + 3/8)", "(1/2 − 3/4)(−3/4 + 3/8)"],
      ["2x + y = 10; x − y = −1", "2x + y = 13; x − y = −1"],
      ["Vertex of y = 2x² + 16x + 29", "Vertex of y = 2x² + 16x + 30"],
    ]) {
      expect(findings(pin("Solution", first), pin("1", second))).toContain("one-number-change");
    }
  });

  it("ignores labels and pairs with two changed givens", () => {
    for (const [first, second] of [
      ["z² − 16", "z² − 25"],
      ["2x(x + 3)", "3x(x + 4)"],
      ["45-45-90: leg 1 = 4; leg 2 = □", "45-45-90: leg 1 = 5; leg 2 = □"],
    ]) expect(findings(pin("1", first), pin("2", second))).toEqual([]);
  });

  it("flags a final operand and repeated coefficient matches, with an inverse-only exemption", () => {
    const one = pin("1", "5x + 3 = 3x + 9", ["3"]);
    const two = pin("2", "7x + 2 = 4x + 14", ["4"]);
    expect(findings(one)).toEqual([]);
    expect(findings(one, two)).toContain("answer-equals-given");
    expect(findings(one, { ...two, inverseByDesign: true })).toEqual([]);
    expect(findings({ ...pin("3", "(−7)² ÷ (−7)", ["−7"]), inverseByDesign: true })).toContain("answer-equals-given");
    expect(findings(pin("4", "2a + 4a − 4a", ["2a"]))).toContain("answer-equals-given");
  });
});

describe("round 4 printed pins", () => {
  it("detects the extra operand on old p003 and accepts its corrected expression", () => {
    const original = pin("1", "4b − 3b + b − 4b");
    expect(findings(original, pin("3", "4b − 3b + b"))).toContain("extra-operand");
    expect(findings(original, pin("3", "7b − 4b − b"))).not.toContain("extra-operand");
  });

  it("compares story givens independent of phrasing and checks physical answers", () => {
    const solution = { ...pin("Solution", "An area is 2(x+2)² + 3(x+2)."), story: true };
    const practice = { ...pin("2", "Two sections have areas 2(x+2)² and 5(x+2).", ["1 2/9"]), story: true, units: ["L"] };
    expect(findings(solution, practice)).toEqual(expect.arrayContaining(["story-one-number-change", "story-answer-realism"]));
    expect(findings(solution, { ...practice, prompt: "Two sections have areas 3(x+2)² and 5(x+2).", answers: ["1 1/2"] }))
      .not.toEqual(expect.arrayContaining(["story-one-number-change", "story-answer-realism"]));
  });

  it("checks repeated parameters, embedded groups and sign-only changes", () => {
    expect(findings(pin("Solution", "(x+8)²+2(x+8)"), pin("1", "(x+1)²+2(x+1)"))).toContain("repeated-parameter");
    expect(findings(pin("3", "(x−9)−(−7x−8)"), pin("4", "(2x+8)−(−7x−8)"))).toContain("shared-embedded-group");
    expect(findings(pin("Solution", "2a²−4ab+2b²"), pin("2", "2a²+4ab+2b²"))).toContain("sign-only-change");
  });
});
