import { radical, times, triangleLengthRegistration, type TriangleFact } from "../triangle-length-registration";

function lengths(n: number): Record<string, TriangleFact> {
  const hypotenuse = n + n;
  const prompt = "30°–60°–90°: hypotenuse " + hypotenuse;
  return {
    "short-leg": [prompt + "; short leg", hypotenuse + " ÷ 2 = " + n, String(n)],
    "long-leg": [prompt + "; long leg", times(hypotenuse) + " - " + times(n) + " = " + 3 * n ** 2, radical(n, 3)],
  };
}
export const specialTriangleFacts = triangleLengthRegistration(
  "geometry.special-triangle", lengths, "long-leg", "30°–60°–90°: hypotenuse 3; long leg",
);
