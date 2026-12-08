// Read an integer polynomial in x for the generator's independent computation.
// Three exact values determine a polynomial of degree at most two. Reject a
// product of higher degree before using those values to recover coefficients.
import { valueOf } from "./fraction-read";

export function readQuadratic(expression: string): [number, number, number] | null {
  if (expression.length > 128 || !/^[0-9x²^()+ ×-]+$/.test(expression)) return null;
  const factors = expression.replace(/x\^2|x²/g, "x×x");
  // Each generated prompt has at most two variable occurrences in a product.
  // This conservative bound also permits two separate linear terms.
  if ((factors.match(/x/g) ?? []).length > 2) return null;
  const explicit = factors.replace(/([0-9x)])(?=[x(])/g, "$1×").replace(/\)(?=\d)/g, ")×");
  const values = [0, 1, -1].map(x => valueOf(explicit.replaceAll("x", `(${x})`)));
  if (values.some(v => !v || v.bottom !== BigInt(1))) return null;
  const [zero, positive, negative] = values.map(v => v!.top);
  const coefficients = [zero, (positive - negative) / BigInt(2), (positive + negative) / BigInt(2) - zero].map(Number);
  return coefficients.every(Number.isSafeInteger) ? [coefficients[0], coefficients[1], coefficients[2]] : null;
}
