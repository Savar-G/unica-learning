import { radical, sumOfSquares, triangleLengthRegistration, type TriangleFact } from "../triangle-length-registration";

function triangleDistance(n: number): Record<string, TriangleFact> {
  const a = n * 3, b = n * 4;
  const d = String(n * 5);
  const pair = sumOfSquares(a, b);
  const p = 5 * n ** 2, q = 7 * n ** 2;
  return {
    perpendicular: [`PH perp. AB; PH ${n * 5}, AH ${n * 12}; PA`, sumOfSquares(n * 5, n * 12), String(n * 13)],
    extended: [`Foot H past A; PH${b},AH${a}; PA`, sumOfSquares(b, a), d],
    "radical-legs": [`Legs sqrt(${p}),sqrt(${q}); hyp.`, `${p} + ${q} = ${12 * n ** 2}`, radical(n + n, 3)],
    coordinates: [
      `Dist. (1,2) to (${a + 1},${b + 2})`,
      [`${a + 1} - 1 = ${a}`, `${b + 2} - 2 = ${b}`, pair],
      d,
    ],
    "fractional-coordinates": [
      `Dist. (-1/2,-1) to (${2 * a - 1}/2,${b - 1})`,
      [`${2 * a - 1}/2 + 1/2 = ${a}`, `${b - 1} + 1 = ${b}`, pair],
      d,
    ],
    intersection: [
      `y=x,y=${n + n}-x meet; dist. (${n + a},${n + b})`,
      [`${n + n} ÷ 2 = ${n}`, `${n + a} - ${n} = ${a}`, `${n + b} - ${n} = ${b}`, pair],
      d,
    ],
  };
}

export const triangleDistanceFacts = triangleLengthRegistration(
  "geometry.triangle-distance", triangleDistance, "radical-legs", "Dist. (1,2) to (1,2)",
);
