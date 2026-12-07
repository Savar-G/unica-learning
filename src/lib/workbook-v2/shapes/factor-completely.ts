import { factorQuadratic } from "./factor-quadratic";

function takeOutCommonFactor(polynomial: string): string | null {
  const match = /^([1-9]\d{0,2})([a-z])\^2-([1-9]\d{0,2})$/.exec(polynomial);
  if (!match) return null;
  const [, leading, variable, constant] = match;
  const common = Number(leading);
  const reducedConstant = Number(constant) / common;
  if (common === 1 || !Number.isInteger(Math.sqrt(reducedConstant))) return null;
  return `${common}(${variable}^2-${reducedConstant})`;
}

export const factorCompletely: typeof factorQuadratic = {
  ...factorQuadratic,
  id: "poly.factor-completely",
  version: 1,
  readLimits(raw) {
    const parsed = factorQuadratic.readLimits(raw);
    if (!parsed.ok) return parsed;
    return parsed.limits.polynomials.every(takeOutCommonFactor)
      ? parsed
      : { ok: false, problem: "polynomials must be differences of two squares after taking out a common integer factor" };
  },
  steps(question) {
    const primitive = takeOutCommonFactor(question.polynomial)!;
    const answer = factorQuadratic.answer(question).parts[0].value;
    return [`${question.polynomial} = ${primitive}`, `${primitive} = ${answer}`, answer]
      .map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const read = factorQuadratic.solveAgain(rows);
    return read && takeOutCommonFactor(read.question.polynomial) ? read : null;
  },
};
