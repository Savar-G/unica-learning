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
