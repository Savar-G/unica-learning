import { radical, sumOfSquares, times, triangleLengthRegistration, type TriangleFact } from "../triangle-length-registration";

function rightTriangle(n: number): Record<string, TriangleFact> {
  const short = n * 5, other = n * 12, hyp = n * 13;
  const ratio = 1 + n;
  return {
    leg: [`Hyp. ${hyp}, leg ${short}; other leg`, `${times(hyp)} - ${times(short)} = ${other ** 2}`, String(other)],
    similar: [`Similar: legs 3,${3 * ratio}; hyp. 5, ?`, `${3 * ratio} ÷ 3 × 5 = ${5 * ratio}`, String(5 * ratio)],
    isosceles: [`45-45-90: leg ${n}; hypotenuse`, sumOfSquares(n, n), radical(n, 2)],
    "joined-45s": [
      `45s: leg ${n}; hyp. as leg; hyp.`,
      `(${times(n)} + ${times(n)}) × 2 = ${(2 * n) ** 2}`,
      String(n + n),
    ],
  };
}

export const rightTriangleFacts = triangleLengthRegistration(
  "geometry.right-triangle", rightTriangle, "isosceles", "Hyp. 13, leg 25; other leg",
);
