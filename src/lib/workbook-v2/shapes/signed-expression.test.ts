import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { signedExpressionFacts } from "../testing/registrations/int-expression";
import { readShapeFingerprints } from "../testing/shape-fingerprints";
import { checkShape } from "../testing/shape-harness";
import { signedExpression } from "./signed-expression";

describe("signed expression", () => {
  it("passes the shape harness", () => {
    const report = checkShape(signedExpression, signedExpressionFacts, { fingerprints: readShapeFingerprints() });
    expect(report.failures).toEqual([]);
    expect(report.evidence.spaces).toBeGreaterThanOrEqual(60);
  });

  it.each([
    ["(-8)^3 ÷ 4", "-128"],
    ["-6^2", "-36"],
    ["(1/2)(1/3)", "1/6"],
    ["(-6)^2", "36"],
    ["(-2/9 + 1/9)(1 1/4 - 0.25)", "-1/9"],
    ["2 - (-3/4 ÷ 1/2)", "3 1/2"],
  ])("reads %s independently", (expression, value) => {
    expect(signedExpression.solveAgain([`${expression}=□`])).toEqual({
      question: { expression },
      answer: { parts: [{ name: "answer", kind: "fraction", value }] },
    });
  });

  it.each(["3/2 + 1/2", "2+3", "2-3 + 1", "100 - 1", "2^2^3", "-2", "(66/67 + 1/68 + 1/69)^3"])("refuses %s", expression => {
    expect(signedExpression.solveAgain([`${expression}=□`])).toBeNull();
  });

  it("varies a repeated denominator together and keeps the two forms distinct", () => {
    const raw = {
      forms: [
        { pattern: "-a/b + c/b", ranges: { a: { min: 1, max: 2 }, b: { min: 4, max: 5 }, c: { min: 3, max: 3 } } },
        { pattern: "-a/b + c/b", ranges: { a: { min: 2, max: 2 }, b: { min: 4, max: 4 }, c: { min: 3, max: 3 } } },
      ],
      result: "rational",
    };
    const read = signedExpression.readLimits(raw);
    expect(read.ok).toBe(true);
    if (!read.ok) throw new Error(read.problem);
    const space = signedExpression.space?.(read.limits);
    expect(space?.count).toBe(4);
    expect(Array.from({ length: 4 }, (_, i) => space?.at(i, "").question.expression)).toEqual([
      "-1/4 + 3/4", "-1/5 + 3/5", "-2/4 + 3/4", "-2/5 + 3/5",
    ]);
  });

  it("credits an equivalent negative fraction with a reduction note", () => {
    const key = { name: "answer", kind: "fraction" as const, value: "-2 1/4" };
    expect(matchAnswer("−2 2/8", key)).toEqual({ result: "right", value: "-2 2/8", note: "reduce" });
    expect(matchAnswer("−9/4", key)).toEqual({ result: "right", value: "-9/4", note: "mixed" });
    expect(matchAnswer("2 2/8", key)).toEqual({ result: "wrong", value: "2 2/8" });
    expect(matchAnswer("(-4/2)", { ...key, value: "-2" })).toEqual({ result: "right", value: "-4/2", note: "whole" });
  });
});
