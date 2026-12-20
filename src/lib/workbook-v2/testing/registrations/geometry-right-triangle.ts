import { GEOMETRY_PRACTICE } from "../../layout/practice-ink";
import { TEMPLATES } from "../../layout/templates";
import { radical, sumOfSquares, times, triangleLengthRegistration, type TriangleFact } from "../triangle-length-registration";

function rightTriangle(n: number): Record<string, TriangleFact> {
  const short = n * 5, other = n * 12, hyp = n * 13;
  const ratio = 1 + n;
  return {
    leg: [`Hyp. ${hyp}, leg ${short}; other leg`, `${times(hyp)} - ${times(short)} = ${other ** 2}`, String(other)],
    similar: [`Similar: legs 3,${3 * ratio}; hyp. 5, ?`, `${3 * ratio} ÷ 3 × 5 = ${5 * ratio}`, String(5 * ratio)],
    isosceles: [`45-45-90: leg ${n}; hypotenuse`, sumOfSquares(n, n), radical(n, 2)],
    "joined-45s": [
      `Both triangles are 45°–45°–90°. AB = AC = ${n}. BC is a leg of triangle BCD, and CD is its hypotenuse. Find CD.`,
      `(${times(n)} + ${times(n)}) × 2 = ${(2 * n) ** 2}`,
      String(n + n),
    ],
  };
}

const PRINT_LAYOUT = GEOMETRY_PRACTICE + "-short-answer";

export const rightTriangleFacts = {
  ...triangleLengthRegistration("geometry.right-triangle", rightTriangle, "isosceles", "Hyp. 13, leg 25; other leg"),
  templates: new Map([[PRINT_LAYOUT, TEMPLATES.get(PRINT_LAYOUT)!]]),
};
