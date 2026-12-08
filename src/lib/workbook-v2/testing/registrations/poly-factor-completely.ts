import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

const display = (polynomial: string) => line(polynomial.replace(/([0-9])(?=[a-z])/g, "$1 ")
  .replaceAll("-", " − "));

function fact(common: number, root: number) {
  const polynomial = `${common}z^2-${common * root * root}`;
  const primitive = `${common}(z^2-${root * root})`;
  const key = `${common}(z-${root})(z+${root})`;
  const answer: Answer = { parts: [{ name: "answer", kind: "simplified-expression", value: key }] };
  return {
    polynomial,
    answer,
    features: { polynomials: polynomial },
    widths: { characters: key.length },
    steps: [`${polynomial} = ${primitive}`, `${primitive} = ${key}`, key].map(said),
  };
}

const fixtures = [fact(6, 4), fact(7, 5), fact(8, 6), fact(9, 7)];
const space = fixtures.map(entry => entry.polynomial);
const limits = (polynomials: readonly string[]) => ({ polynomials: [...polynomials] });
const rule: LimitRule = {
  values: fc.subarray(space, { minLength: 1 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (one, other) => Array.isArray(one) && Array.isArray(other) ? [...new Set([...one, ...other])] : [],
  bad: [null, undefined, [], "z", [false], [space[0], space[0]], ["z^2-16"]],
};
const small = fixtures[0], large = fixtures[3];

export const factorCompletelyFacts: ShapeRegistration = {
  id: "poly.factor-completely",
  working: "integer-quadratic-factors",
  limits: { polynomials: rule },
  read(rows) {
    const printed = expressionIn(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const polynomial = printed.replaceAll("−", "-").replace(/\s+/g, "");
    return fixtures.find(entry => entry.polynomial === polynomial) ?? null;
  },
  space: space.map(display),
  cases: [{ name: "common factors before differences of squares", limits: limits(space) }],
  smallSpaces: [{
    name: "two different common factors",
    limits: limits([small.polynomial, large.polynomial]),
    questions: [display(small.polynomial), display(large.polynomial)],
  }],
  examples: [{
    name: "remove the common factor before factoring the remaining squares",
    rows: display(small.polynomial), answer: small.answer, steps: small.steps,
  }],
  harder: [{ name: "larger constant", easier: display(small.polynomial), harder: display(large.polynomial) }],
  witnesses: [{ limit: "polynomials", limits: limits([small.polynomial]), inside: display(small.polynomial), outside: display(large.polynomial) }],
  refusedLimits: [{
    name: "no common factor to take out",
    raw: limits(["z^2-16"]),
    problem: "polynomials must be differences of two squares after taking out a common integer factor",
  }],
  refusedRows: [
    { name: "no common factor", rows: display("z^2-16") },
    { name: "remaining expression is a trinomial", rows: display("6z^2+12z+6") },
    { name: "remaining constant is not a square", rows: display("6z^2-18") },
  ],
};
