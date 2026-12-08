import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

const display = (polynomial: string) => line(polynomial.replace(/([0-9])(?=[a-z])/g, "$1 ")
  .replaceAll("+", " + ").replaceAll("-", " − "));

function fact(roots: readonly [number, number]) {
  const [left, right] = roots;
  const sum = left + right, product = left * right;
  const polynomial = sum === 0 ? `z^2${product}` : `z^2+${sum}z+${product}`;
  const value = `(z${left < 0 ? "" : "+"}${left})(z+${right})`;
  const rewritten = sum === 0 ? `z^2-${right}^2` : polynomial;
  const preparation = sum === 0 ? [`${polynomial} = ${rewritten}`] : [
    `${left} + ${right} = ${sum}`,
    `${left} × ${right} = ${product}`,
  ];
  const answer: Answer = { parts: [{ name: "answer", kind: "simplified-expression", value }] };
  return {
    polynomial,
    answer,
    features: { polynomials: polynomial },
    widths: { characters: value.length },
    steps: [...preparation, `${rewritten} = ${value}`, value].map(said),
  };
}

const fixtures = [
  fact([2, 5]), fact([4, 5]), fact([5, 7]), fact([5, 10]),
  fact([-2, 2]), fact([-7, 7]), fact([-8, 8]),
];
const space = fixtures.map(entry => entry.polynomial);
const limits = (polynomials: readonly string[]) => ({ polynomials: [...polynomials] });
const rule: LimitRule = {
  values: fc.subarray(space, { minLength: 1 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (one, other) => Array.isArray(one) && Array.isArray(other) ? [...new Set([...one, ...other])] : [],
  bad: [null, undefined, [], "z", [false], [space[0], space[0]], ["z^2+6z+9"]],
};
const trinomial = fixtures[1], square = fixtures[5];

export const factorMonicFacts: ShapeRegistration = {
  id: "poly.factor-monic",
  working: "integer-quadratic-factors",
  limits: { polynomials: rule },
  read(rows) {
    const printed = expressionIn(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const polynomial = printed.replaceAll("−", "-").replace(/\s+/g, "");
    return fixtures.find(entry => entry.polynomial === polynomial) ?? null;
  },
  space: space.map(display),
  cases: [
    { name: "both factorizations", limits: limits(space) },
    { name: "positive binomial factors", limits: limits(space.slice(0, 4)) },
    { name: "differences of squares", limits: limits(space.slice(4)) },
  ],
  smallSpaces: [{
    name: "a trinomial and a difference of squares",
    limits: limits([trinomial.polynomial, square.polynomial]),
    questions: [display(trinomial.polynomial), display(square.polynomial)],
  }],
  examples: [
    { name: "find the sum and product", rows: display(trinomial.polynomial), answer: trinomial.answer, steps: trinomial.steps },
    { name: "rewrite the constant as a square", rows: display(square.polynomial), answer: square.answer, steps: square.steps },
  ],
  harder: [{ name: "positive factors then opposite signs", easier: display(trinomial.polynomial), harder: display(square.polynomial) }],
  witnesses: [{ limit: "polynomials", limits: limits([trinomial.polynomial]), inside: display(trinomial.polynomial), outside: display(square.polynomial) }],
  refusedLimits: [{
    name: "a repeated factor",
    raw: limits(["z^2+6z+9"]),
    problem: "polynomials must be differences of two squares or monic trinomials with distinct positive factor constants",
  }],
  refusedRows: [
    { name: "repeated factor", rows: display("z^2+6z+9") },
    { name: "both factor constants negative", rows: display("z^2-9z+20") },
    { name: "nonmonic", rows: display("4z^2-9") },
  ],
};
