import { affineExpression, type Affine } from "./shapes/affine-expression";
import { normalizeLinearEquation } from "./shapes/exact-linear-equation";

function modelSides(text: string): [Affine, Affine] | null {
  const [left, right, ...rest] = normalizeLinearEquation(text).split("=").map(affineExpression);
  return left && right && !rest.length ? [left, right] : null;
}

export const isLinearModel = (text: string): boolean => modelSides(text) !== null;
const sameSide = (a: Affine, b: Affine): boolean =>
  a.coefficient.top === b.coefficient.top && a.coefficient.bottom === b.coefficient.bottom &&
  a.constant.top === b.constant.top && a.constant.bottom === b.constant.bottom;

/** A model must retain the two quantities. Accept swapped sides and equivalent rewrites of either quantity. */
export function matchLinearModel(text: string, expected: string): boolean | null {
  const actual = modelSides(text);
  const model = modelSides(expected);
  if (!actual || !model) return null;
  return (sameSide(actual[0], model[0]) && sameSide(actual[1], model[1])) ||
    (sameSide(actual[0], model[1]) && sameSide(actual[1], model[0]));
}
