import { evaluate, same } from "./fraction-facts";

// Each permitted side is a polynomial of degree at most two. Equality at
// three distinct inputs proves that all three coefficients agree.
function substitute(side: string, x: number) {
  const collected = /^(?:\d*x\^2(?:\+\d+x)?(?:\+\d+)?|\d+x)$/;
  const terms = /^\d+x (?:×|\+) \d+x$/;
  const brackets = /^\(x \+ \d+\)\(x \+ \d+\)$/;
  const linear = /^\d+x \+ \d+$/;
  const commonLetter = /^\d+x\^2 \+ \d+x$/;
  const factored = /^\d+x?\(x\+\d+\)$/;
  if (![collected, terms, brackets, linear, factored, commonLetter].some(re => re.test(side))) return null;
  const numeric = side.replace(/x\(/g, "x×(").replace(/(\d)\(/g, "$1×(").replace(/(\d)x/g, "$1×x").replaceAll("x^2", "(x × x)").replaceAll(")(", ") × (").replaceAll("x", String(x));
  return evaluate(numeric);
}
export function polynomialStepProblem(text: string) {
  const sides = text.split(" = ");
  if (sides.length !== 2) return { unread: text };
  for (const x of [0, 1, 2]) {
    const left = substitute(sides[0], x), right = substitute(sides[1], x);
    if (!left || !right) return { unread: text };
    if (!same(left, right)) return { wrong: text };
  }
  return null;
}

/** Factorization must preserve the coefficients of the expanded quadratic. */
export function factoringStepProblem(text: string) {
  const [left, right, ...more] = text.split(" = ");
  const expanded = /^(?:[1-9]\d*)?x\^2(?:[+-][1-9]\d*x)?(?:[+-][1-9]\d*)?$/;
  const factors = /^(?:[1-9]\d*)?(?:x|\((?:[1-9]\d*)?x[+-][1-9]\d*\))\((?:[1-9]\d*)?x[+-][1-9]\d*\)$/;
  if (more.length || !expanded.test(left) || !factors.test(right)) return { unread: text };
  const at = (expression: string, x: number) => evaluate(
    expression.replaceAll("x^2", "(x×x)").replace(/([0-9x)])(?=[x(])/g, "$1×").replaceAll("x", `(${x})`),
  );
  for (const x of [0, 1, -1]) {
    const lhs = at(left, x), rhs = at(right, x);
    if (!lhs || !rhs) return { unread: text };
    if (!same(lhs, rhs)) return { wrong: text };
  }
  return null;
}

/** A symbolic solution must preserve the original equation when substituted
 * for x. Each side is affine, so the origin and each unit input suffice. */
export function literalEquationStepProblem(text: string) {
  const match = /^([\dabcx+\-/()]+)=([abc]|\d+), x = ([\dabc+\-/()]+)$/.exec(text);
  if (!match) return { unread: text };
  const [, source, expected, written] = match;
  const substituted = source.replace(/(\d)?x/, (_, coefficient?: string) =>
    (coefficient === undefined ? "" : `${coefficient}×`) + `(${written})`);
  const at = (expression: string, active: string) => evaluate(
    expression.replace(/(\d)(?=[abc])/g, "$1×").replaceAll("/", "÷")
      .replace(/[abc]/g, letter => letter === active ? "1" : "0"),
  );
  for (const active of ["", "a", "b", "c"]) {
    const a = at(substituted, active), b = at(expected, active);
    if (!a || !b) return { unread: text };
    if (!same(a, b)) return { wrong: text };
  }
  return null;
}
