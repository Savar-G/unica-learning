import { expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { faceTokenText } from "../contract";
import { factorQuadratic } from "./factor-quadratic";
import { factorPowerDifference } from "./factor-power-difference";
import { factoringCoefficients } from "./factoring-coefficients";

it.each([
  ["a^2+ma+9=(a+n)^2", ["6", "3"]],
  ["m-8x+x^2=(x-n)^2", ["16", "4"]],
  ["(t+5)^2=t^2+mt+n", ["10", "25"]],
  ["(b-n)^2=b^2-mb+16", ["8", "4"]],
  ["m+10q+q^2=(q+n)^2", ["25", "5"]],
  ["u^2-mu+n=(u-6)^2", ["12", "36"]],
] as const)("reads the two positive missing numbers from the printed equation %s", (expression, expected) => {
  const question = { method: "square", expression } as const;
  expect(factoringCoefficients.readLimits({ problems: [question] }).ok).toBe(true);
  const face = factoringCoefficients.face(question);
  if (face.kind !== "fields") throw Error("Expected two missing numbers");
  expect(face.rows.map(row => row.label)).toEqual(["m", "n"]);
  const read = factoringCoefficients.solveAgain([face.prompt, ...face.rows.map(row => row.label + "□")]);
  expect(read?.question).toEqual(question);
  expect(read?.answer.parts.map(part => part.value)).toEqual(expected);
  for (const part of read!.answer.parts) {
    expect(matchAnswer(part.value, part)?.result).toBe("right");
    expect(matchAnswer("-" + part.value, part)?.result).not.toBe("right");
  }
});

it("keeps the version 2 factoring steps and uses the approved order in the STIX Solution", () => {
  const question = { method: "prime", expression: "2x^2+11x+12=(2x+m)(x+n)" } as const;
  const original = ["2 × 4 + 3 = 11", "3 × 4 = 12", "3, 4"];
  expect(factoringCoefficients.steps(question).map(step => step.text)).toEqual(original);
  expect(factoringCoefficients.workedSteps!(question).map(step => step.text)).toEqual(original);
  expect(factoringCoefficients.workedSteps!(question, undefined, "stix").map(step => step.text)).toEqual([
    "m × n = 12: try 3 × 4.", "2n + m = 11: 2 × 4 + 3 = 11.", "3, 4",
  ]);
});

it("rejects duplicate missing positions with unchanged givens and invalid square equations", () => {
  const problems = ["x^2-mx+16=(x-n)^2", "(t-n)^2=16-mt+t^2"].map(expression => ({ method: "square", expression }));
  expect(factoringCoefficients.readLimits({ problems }).ok).toBe(false);
  for (const expression of ["x^2-mx+16=(t-n)^2", "m-9x+x^2=(x-n)^2", "x^2-mx+n=(x+6)^2"]) {
    expect(factoringCoefficients.readLimits({ problems: [{ method: "square", expression }] }).ok).toBe(false);
  }
});

it("preserves the factored result and printed order with the constant square first", () => {
  const question = { polynomial: "49-4b^2" };
  const face = factorQuadratic.face(question);
  if (face.kind !== "equation" || "blank" in face.tokens[0]) throw Error("Expected a polynomial");
  const printed = faceTokenText(face.tokens[0]);
  expect(printed).toBe("49 − 4 b^2");
  const read = factorQuadratic.solveAgain([printed + "=□"]);
  expect(read?.question).toEqual(question);
  expect(matchAnswer("(7-2b)(7+2b)", read!.answer.parts[0])?.result).toBe("right");
});

it("factors the common number and the difference of powers through printed readback", () => {
  const question = { expression: "4m^4-324" };
  const face = factorPowerDifference.face(question);
  if (face.kind !== "equation" || "blank" in face.tokens[0]) throw Error("Expected a difference of powers");
  const printed = faceTokenText(face.tokens[0]);
  expect(printed).toBe("4 m^4 − 324");
  const read = factorPowerDifference.solveAgain([printed + "=□"]);
  expect(read?.question).toEqual(question);
  expect(read?.answer.parts[0].value).toBe("4(m-3)(m+3)(m^2+9)");
  expect(factorPowerDifference.solveAgain([printed.replace("324", "325") + "=□"])).toBeNull();
});


it("shows the signed product and sum of the constants in a worked trinomial", () => {
  expect(factorQuadratic.workedSteps!({ polynomial: "x^2-5x+6" }).map(step => step.text)).toEqual([
    "Product: (-2) × (-3) = 6.",
    "Sum: (-2) + (-3) = -5.",
    "(x-3)(x-2)",
  ]);
});

it("takes out the common factor before showing the two squares", () => {
  expect(factorQuadratic.workedSteps!({ polynomial: "2x^2-8" }).map(step => step.text)).toEqual([
    "Take out the common factor 2.",
    "Difference of squares: (x)^2 - (2)^2.",
    "2(x-2)(x+2)",
  ]);
});
