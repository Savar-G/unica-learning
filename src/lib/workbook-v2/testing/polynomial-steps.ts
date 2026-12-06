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

/** Two expanded polynomials agree if their coefficients agree. Substituting
 * large, separate powers of a single base puts every coefficient in a
 * distinct digit, with room for the full signed difference. */
export function distributeMonomialStepProblem(text: string) {
  const [left, right, ...extra] = text.split(" = ");
  const factor = String.raw`[1-9]?(?:[a-z](?:\^[2-4])?){1,2}`;
  const term = String.raw`(?:${factor}|[1-9])`;
  const product = String.raw`${factor}\(-?${term}(?:[+-]${term}){1,2}\)`;
  const output = String.raw`(?:[1-9]\d{0,2}?(?:[a-z](?:\^[2-8])?){0,2}|(?:[a-z](?:\^[2-8])?){1,2})`;
  if (extra.length || !new RegExp(`^-?${product}(?:[+-]${product})?$`).test(left) ||
      !new RegExp(`^(?:0|-?${output}(?:[+-]${output}){0,5})$`).test(right)) return { unread: text };
  const letters = [...new Set(text.match(/[a-z]/g))].sort();
  if (letters.length > 2) return { unread: text };
  const base = BigInt(16384);
  const digits = new Map(letters.map((letter, i) => [letter, String(base ** BigInt(17 ** i))]));
  const at = (side: string) => evaluate(side.replace(/([a-z])\^([2-8])/g, (_, letter: string, p: string) => letter.repeat(Number(p)))
    .replace(/([0-9a-z)])(?=[a-z(])/g, "$1×").replace(/[a-z]/g, letter => digits.get(letter)!));
  const a = at(left), b = at(right);
  if (!a || !b) return { unread: text };
  return same(a, b) ? null : { wrong: text };
}
