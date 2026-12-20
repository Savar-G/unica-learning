import { expect, it } from "vitest";
import { distributeMonomial } from "./distribute-monomial";
import { monomialDivision } from "./monomial-division";
import { monomialPower } from "./monomial-power";
import { monomialProduct } from "./monomial-product";

it("multiplies signed coefficients and adds the exponents of the same letter", () => {
  const question = { product: "(-3n^2)(2n^4)" };
  expect(monomialProduct.workedSteps!(question).map(step => step.text)).toEqual([
    "Multiply coefficients: (-3) × 2 = -6.",
    "Add matching exponents. n: 2 + 4 = 6.",
    "-6n^6",
  ]);
});

it("adds the exponents from a monomial and a powered factor after applying the power", () => {
  const question = { product: "(3n^2)(-n^2)^3" };
  expect(monomialPower.workedSteps!(question).map(step => step.text)).toEqual([
    "Coefficients: 3 × (-1)^3 = -3.",
    "Multiply, then add matching exponents. n: 2 + 2 × 3 = 8.",
    "-3n^8",
  ]);
});

it("uses the reciprocal of a fractional divisor and subtracts like exponents", () => {
  const question = { quotient: "((3/4)t^5)/((-1/2)t^3)" };
  expect(monomialDivision.workedSteps!(question).map(step => step.text)).toEqual([
    "Divide coefficients: (3/4) × (-2) = -3/2.",
    "Subtract the exponents. t: 5 - 3 = 2.",
    "-3/2t^2",
  ]);
});

it("shows the four products before collecting the two-letter terms", () => {
  const question = { expression: "3b(a+b)-2a(b-a)" };
  expect(distributeMonomial.workedSteps!(question).map(step => step.text)).toEqual([
    "Distribute: 3b × a + 3b × b + (-2a) × b + (-2a) × (-a)",
    "Multiply: 3ab+3b^2-2ab+2a^2",
    "Collect and simplify: 2a^2+ab+3b^2",
    "2a^2+ab+3b^2",
  ]);
});
