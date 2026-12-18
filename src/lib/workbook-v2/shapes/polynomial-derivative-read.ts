import { expressionOf } from "./fraction-read";

export const DERIVATIVE_OPERATOR = /^d⁄\(d x\) \((.+)\)$/;

export function readPolynomialDerivative(rows: readonly string[]) {
  const printed = DERIVATIVE_OPERATOR.exec(expressionOf(rows) ?? "")?.[1];
  if (!printed || printed.trim() !== printed) return null;
  const ink = /(?:([+−]) )?(?:([2-9]) (?=x))?(x(?:\^([2-6]))?|[1-9])(?: |$)/gy;
  const parts: string[] = [];
  const derivative: string[] = [];
  let lastPower = 7;
  for (let at = 0; at < printed.length; at = ink.lastIndex) {
    ink.lastIndex = at;
    const match = ink.exec(printed);
    if (!match || (at > 0 ? !match[1] : match[1] === "+")) return null;
    const [, operator, factor, term, exponent] = match;
    const variable = term.startsWith("x");
    if (!variable && factor) return null;
    const degree = variable ? Number(exponent ?? 1) : 0;
    if (degree >= lastPower) return null;
    lastPower = degree;
    const coefficient = Number(variable ? factor ?? 1 : term);
    const sign = operator === "−" ? "-" : operator ?? "";
    parts.push(sign + (variable ? factor ?? "" : "") + term);
    if (degree === 0) continue;
    let magnitude = 0;
    for (let i = 0; i < degree; i++) magnitude += coefficient;
    const letters = degree === 1 ? "" : degree === 2 ? "x" : `x^${degree - 1}`;
    derivative.push(sign + (magnitude === 1 && letters ? "" : magnitude) + letters);
  }
  if (parts.length > 4) return null;
  const value = derivative.join("") || "0";
  return {
    question: { polynomial: parts.join("") },
    answer: { parts: [{ name: "answer", kind: "simplified-expression" as const, value }] },
  };
}
