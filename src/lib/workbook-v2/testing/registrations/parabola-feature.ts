import { expanded, parabolaRegistration, signed, type Length } from "../parabola-registration";

function features(x: number, y: number): Record<string, Length> {
  const greatest = y % 2 !== 0;
  const { polynomial, substitutions } = expanded(x, y, greatest ? "-x^2" : "x^2", greatest ? -2 : 2);
  const sign = signed(-x);
  const shift = sign ? `(x${sign})` : "x";
  return {
    extreme: [`${greatest ? "Max" : "Min"} of y=${polynomial}`, substitutions, String(y)],
    axis: [`Axis of y=3${shift}^2${signed(y)}, x`, [`0 - (${-x}) = ${x}`], String(x)],
  };
}

export const parabolaFeatureFacts = parabolaRegistration("parabola.feature", "signed-number", features, "Axis of y=3(x+15)^2, x");
