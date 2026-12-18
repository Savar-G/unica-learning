import { describe, expect, it } from "vitest";
import { matchAnswer } from "./answer-kinds";
import {
  isCollectedPolynomialKey,
  isCompleteFactorizationKey,
  matchesCollectedPolynomial,
  matchesCompleteFactorization,
  matchesFactoredResponse,
  polynomialResponse,
} from "./placement-polynomial";

describe("collected polynomials with decimal coefficients", () => {
  it.each(["0.5x+1", ".5x+1", "0.50x + 1", "1 + 0.5x", "0.5·x+1", "x/2+1"])("credits %s for 1/2x+1", (text) => {
    expect(matchesCollectedPolynomial(text, "1/2x+1")).toBe(true);
  });

  it("reads decimals as exact reduced fractions, with their signs", () => {
    expect(matchesCollectedPolynomial("-2.25x^2+1.50x", "-9/4x^2+3/2x")).toBe(true);
    expect(matchesCollectedPolynomial("x-.5", "x-1/2")).toBe(true);
    expect(matchesCollectedPolynomial("-0.5x", "-1/2x")).toBe(true);
    expect(matchesCollectedPolynomial("1.0x+2", "x+2")).toBe(true);
    expect(matchesCollectedPolynomial("0.3x", "1/3x")).toBe(false);
    expect(matchesCollectedPolynomial("0.5x+1", "1/2x-1")).toBe(false);
  });

  it("still requires collected terms and lowest-terms fractions beside decimals", () => {
    expect(matchesCollectedPolynomial("0.25x+0.25x+1", "1/2x+1")).toBe(false);
    expect(matchesCollectedPolynomial("0.5x+2/2", "1/2x+1")).toBe(false);
    expect(matchesCollectedPolynomial("0.0x+1", "1")).toBe(false);
  });

  it.each(["1.2.3x", ".x+1", "x+.", "1.x", "1e5x", "1e5", "0.5x+1)", "0. 5x+1", "0 .5x+1", "0.5/2x", "0.5x/2", "0.1234567890123456x"])(
    "does not read the malformed %s as a polynomial",
    (text) => {
      expect(matchesCollectedPolynomial(text, "1/2x+1")).toBe(false);
    },
  );

  it("keeps integer and fraction answers as before", () => {
    expect(matchesCollectedPolynomial("2x+3x^2", "3x^2+2x")).toBe(true);
    expect(matchesCollectedPolynomial("1/2x + 1", "1/2x+1")).toBe(true);
    expect(matchesCollectedPolynomial("2/4x+1", "1/2x+1")).toBe(false);
    expect(matchesCollectedPolynomial("x^2+2x^2+2x", "3x^2+2x")).toBe(false);
    expect(matchesCollectedPolynomial("1 2x", "12x")).toBe(false);
  });

  it("never takes a decimal as a stored key", () => {
    expect(isCollectedPolynomialKey("1/2x+1")).toBe(true);
    expect(isCollectedPolynomialKey("0.5x+1")).toBe(false);
  });
});

describe("complete factorizations", () => {
  it("marks an unreduced bracket wrong though the workbook notes it as right", () => {
    expect(matchAnswer("2(x+2/2)", { name: "answer", kind: "simplified-expression", value: "2(x+1)" })).toMatchObject({ result: "right", note: "reduce" });
    expect(matchesCompleteFactorization("2(x+2/2)", "2(x+1)")).toBe(false);
    expect(matchesCompleteFactorization("(x+2/2)2", "2(x+1)")).toBe(false);
  });

  it.each([
    ["2(x+1)", "2(x+1)"],
    ["2(1+x)", "2(x+1)"],
    ["(x+1)×2", "2(x+1)"],
    ["(x+1)(x+2)", "(x+2)(x+1)"],
    ["(x+2)(x+1)", "(x+2)(x+1)"],
    ["2(x-1)(x+1)", "2(x-1)(x+1)"],
    ["2(x+1)(x-1)", "2(x-1)(x+1)"],
  ])("credits the reordered %s for %s", (text, expected) => {
    expect(isCompleteFactorizationKey(expected)).toBe(true);
    expect(matchesCompleteFactorization(text, expected)).toBe(true);
  });

  it("does not credit a decimal inside a factor", () => {
    expect(matchesCompleteFactorization("2(x+1.0)", "2(x+1)")).toBe(false);
    expect(matchesCompleteFactorization("(x+1.0)(x+2)", "(x+2)(x+1)")).toBe(false);
    expect(matchesCompleteFactorization("2(0.5x+1)", "x+2")).toBe(false);
  });
});

describe("polynomialResponse", () => {
  it("refuses unpaired UTF-16 surrogates before any reader or jsonb write", () => {
    expect(polynomialResponse(["2x+1\uD800"])).toBeNull();
    expect(polynomialResponse(["\uDC00x"])).toBeNull();
    expect(polynomialResponse(["x\uDC00\uD800"])).toBeNull();
    expect(isCollectedPolynomialKey("x\uD83D")).toBe(false);
  });

  it("keeps well-formed text, including a paired surrogate", () => {
    expect(polynomialResponse([" 2x+1 "])).toBe("2x+1");
    expect(polynomialResponse(["x😀"])).toBe("x😀");
    expect(polynomialResponse(["x\u0000"])).toBeNull();
    expect(polynomialResponse(["x".repeat(65)])).toBeNull();
  });
});

describe("typed letters and brackets that do not change the answer", () => {
  it.each([["3X+2", "3x+2"], ["(3x+2)", "3x+2"], [" ( 2 + 3X ) ", "3x+2"], ["X^2-XY", "x^2-xy"]])("credits %s for %s", (text, key) => {
    expect(matchesCollectedPolynomial(text, key)).toBe(true);
  });

  it.each([["(X+5)(X+8)", "(x+5)(x+8)"], ["((x+5)(x+8))", "(x+5)(x+8)"], ["(X^2+2X+2)(X^2-2X+2)", "(x^2+2x+2)(x^2-2x+2)"]])("credits the factorization %s", (text, key) => {
    expect(matchesCompleteFactorization(text, key)).toBe(true);
  });

  it("credits a bracketed capital product where a factored answer is accepted", () => {
    expect(matchesFactoredResponse("(X(X+2))", "x^2+2x")).toBe(true);
    expect(matchesFactoredResponse("(X(X+3))", "x^2+2x")).toBe(false);
  });

  it.each(["x2+3x-1", "x**2+3x-1", "x^(2)+3x-1", "[x2+3x-1]"])("credits the square typed as %s", text => {
    expect(matchesCollectedPolynomial(text, "x^2+3x-1")).toBe(true);
  });

  it("still refuses wrong values and unfinished work", () => {
    expect(matchesCollectedPolynomial("2x+3x-1", "x^2+3x-1")).toBe(false);
    expect(matchesCollectedPolynomial("x3+3x-1", "x^2+3x-1")).toBe(false);
    expect(matchesCompleteFactorization("(x2-4)(x2-9)", "(x-2)(x+2)(x-3)(x+3)")).toBe(false);
    expect(matchesCompleteFactorization("(2x+x+1)(2x-x+1)", "(x^2+x+1)(x^2-x+1)")).toBe(false);
    expect(matchesCollectedPolynomial("(3X+1)", "3x+2")).toBe(false);
    expect(matchesCollectedPolynomial("(X+2X+2)", "3x+2")).toBe(false);
    expect(matchesCollectedPolynomial("(3x+2", "3x+2")).toBe(false);
    expect(matchesCompleteFactorization("(X^2+13X+40)", "(x+5)(x+8)")).toBe(false);
    expect(matchesCompleteFactorization("(x+5)(x+7)", "(x+5)(x+8)")).toBe(false);
  });

  it("keeps what the child typed", () => {
    expect(polynomialResponse(["(3X+2)"])).toBe("(3X+2)");
  });
});
