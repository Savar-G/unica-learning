import { valueOf } from "./fraction-read";

const zero = [0, 0, 0];
const points = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const checks = [
  [-1, 0, 0], [0, -1, 0], [0, 0, -1],
  [1, 1, 0], [1, 0, 1], [0, 1, 1], [2, 2, 2],
];

function coefficientsOf(ink: string): number[] | null {
  if (ink.length > 113 || !/^[xyz0-9()+\-=]+$/.test(ink)) return null;
  const [left, right, extra] = ink.split("=");
  if (!left || !right || extra !== undefined) return null;
  const expression = `(${left})-(${right})`.replace(/([xyz0-9)])(?=[xyz(])/g, "$1×");
  const at = (point: readonly number[]): number | null => {
    const value = valueOf(expression.replace(/[xyz]/g, letter => `(${point["xyz".indexOf(letter)]})`));
    return value?.bottom === BigInt(1) && value.top >= BigInt(-100000) && value.top <= BigInt(100000)
      ? Number(value.top) : null;
  };
  const origin = at(zero), basis = points.map(at);
  if (origin === null || !basis.every(value => value !== null)) return null;
  const coefficients = basis.map(value => value - origin);
  const isLinear = checks.every(point => {
    const expected = coefficients.reduce((total, coefficient, i) => total + coefficient * point[i], origin);
    return at(point) === expected;
  });
  return isLinear && [...coefficients, origin].every(value => Math.abs(value) <= 9999)
    ? [...coefficients, -origin] : null;
}

/** Read the visible equations as exact arithmetic, independently of the
 * parser used to build their keys. Evaluation at zero and the unit vectors
 * recovers the coefficients of the printed affine expressions. */
export function printedThreeEquations(equations: readonly string[]): number[][] | null {
  if (equations.length !== 3) return null;
  const rows = equations.map(coefficientsOf);
  return rows.every(row => row !== null) ? rows : null;
}
