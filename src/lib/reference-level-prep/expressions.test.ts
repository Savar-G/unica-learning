import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { addMath, addSequence, emptyMathIndex, expressionKeys, findMath, numberRuns, solvedForm } from "./expressions";

describe("expressionKeys", () => {
  it.each([
    ["a fact", "13 × 17", ["13×17"]],
    ["a fact with its answer", "13 × 11 = 143", ["13×11"]],
    ["a spaced x and slash", "413 x 12 and 144 / 12", ["413×12", "144÷12"]],
    ["a missing number keeps the equation", "11 × □ = 121", ["11×□=121"]],
    ["a linked pair", "12 × □ = 132 → 132 ÷ 12 = □", ["12×□=132", "132÷12"]],
    ["a bracket division", "12) 144 and 12)156", ["144÷12", "156÷12"]],
    ["a fact at the end of a sentence", "such as 11 × □ = 143. Think", ["11×□=143"]],
    ["a spaced hyphen chain", "105 - 110 - 115 - □", ["105−110−115−□"]],
    ["a compact star", "13*17", ["13×17"]],
    ["a compact slash", "221/13", ["221÷13"]],
  ])("finds %s", (_name, text, keys) => {
    expect(expressionKeys(text)).toEqual(keys);
  });

  it.each([
    ["a lone number", "page 2 of 10"],
    ["a range", "Unica pages 1-20, sheets 11-20"],
    ["a form id", "arith mul 2x1 vertical carries=ones_to_tens+tens_to_hundreds"],
    ["a sign with one number", "the ×2 facts"],
    ["a list", "Topics 1, 2, 3 review"],
    ["a decimal inside", "1.5 × 12"],
    ["a compact x", "2x1"],
    ["a compact hyphen", "1-20"],
  ])("finds nothing in %s", (_name, text) => {
    expect(expressionKeys(text)).toEqual([]);
  });

  it("finds a fact in any spacing", () => {
    fc.assert(
      fc.property(fc.nat(999), fc.nat(99), fc.constantFrom("", " ", "  "), (a, b, gap) => {
        expect(expressionKeys(`see ${a}${gap}×${gap}${b} here`)).toEqual([`${a}×${b}`]);
      }),
    );
  });
});

describe("numberRuns and solvedForm", () => {
  it("splits runs of three numbers or more and fills boxes with the answers in order", () => {
    expect(numberRuns("count 105, 110, 115 then 1-20")).toEqual([[105, 110, 115]]);
    expect(solvedForm("12 × □ = 132 → 132 ÷ 12 = □", ["11", "11"])).toBe("12 × 11 = 132 → 132 ÷ 12 = 11");
    expect(solvedForm("11 × □ = 121", ["x"])).toBeNull();
    expect(solvedForm("11 × □ = 121", ["11", "12"])).toBeNull();
  });
});

describe("findMath", () => {
  const index = () => {
    const math = emptyMathIndex();
    addMath(math, "demo:Z:11a", "13 × 17 = □");
    addMath(math, "demo:Z:12a", "13 × 17 = 221 → 221 ÷ 13 = 17");
    addSequence(math, "demo:Z:13a", [105, 110, 115]);
    return math;
  };

  it("names each page that prints the expression, and finds a whole printed sequence", () => {
    expect(findMath("Link 13 × 17 to adding thirteens.", index())).toEqual([{ key: "13×17", refs: new Set(["demo:Z:11a", "demo:Z:12a"]) }]);
    expect(findMath("Count on: 105, 110, 115, 120.", index())).toEqual([{ key: "seq:105,110,115", refs: new Set(["demo:Z:13a"]) }]);
  });

  it("finds nothing in prose numbers or in part of a sequence", () => {
    expect(findMath("Multiply by 13 and 17. Count 105, 110 and stop.", index())).toEqual([]);
  });
});
