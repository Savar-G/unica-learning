import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line as withBlank, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

const fixtures = new Map<string, string>();
for (const a of [2, 3, 4, 5, 6, 7, 8]) for (const b of [1, 2, 3, 4, 5]) for (const c of [1, 2, 3, 4]) {
  if (![2, 3, 5, 7].some(divisor => a % divisor === 0 && b % divisor === 0)) {
    fixtures.set(`${a}x^2+${a*c+b}x+${b*c}`, `(${a}x+${b})(x+${c})`);
  }
}
const basic = "2x^2+5x+3";
const negative = "2x^2-5x+2";
fixtures.set(negative, "(2x-1)(x-2)");
const opposite = "3x^2-x-2";
fixtures.set(opposite, "(3x+2)(x-1)");
const homogeneous = "4a^2-3ab-b^2";
fixtures.set(homogeneous, "(4a+b)(a-b)");
const scalar = "8x^2+8x+2";
fixtures.set(scalar, "2(2x+1)^2");
const letter = "4x^3+4x^2+x";
fixtures.set(letter, "x(2x+1)^2");
const second = "2x^2+7x+5";
const all = [...fixtures.keys()].sort();
// These worked examples exercise repeated factors without extending the pinned seed space.
const perfectSquares = [
  "x^2-14x+49",
  "9a^2-24ab+16b^2",
  "5x^3-30x^2+45x",
];
fixtures.set(perfectSquares[0], "(x-7)^2");
fixtures.set(perfectSquares[1], "(3a-4b)^2");
fixtures.set(perfectSquares[2], "5x(x-3)^2");
// The harness inserts or changes a sign in the printed rows. Several
// mutations are still valid polynomials with different factorizations.
for (const polynomial of [basic, scalar, letter, second]) {
  const value = fixtures.get(polynomial)!;
  const sign = polynomial.indexOf("+");
  if (sign > 0) {
    const changed = polynomial.slice(0, sign) + "-" + polynomial.slice(sign+1);
    const factors = value.replace(/\+(?=[0-9])/g, "-");
    fixtures.set(changed, factors);
  }
}
// Negating the leading term alone also changes the roots in these cases.
fixtures.set("-2x^2+5x+3", "-(2x+1)(x-3)");
const line = (polynomial: string) => withBlank(polynomial.replace(/([0-9a-z])(?=[a-z])/g, "$1 ")
  .replace(/\+/g, " + ").replace(/-/g, " − ").replace(/^ /, ""));
const limits = (polynomials: readonly string[]) => ({ polynomials: [...polynomials].sort() });
const rule: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 24 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [2], [basic, basic], ["x^2+x+7"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function evidence(polynomial: string, value: string) {
  return { answer: key(value), features: { polynomials: polynomial }, widths: { characters: value.length },
    steps: [`${polynomial} = ${value}`, value].map(said) };
}

export const factorQuadraticFacts: ShapeRegistration = {
  id: "poly.factor-quadratic",
  working: "integer-quadratic-factors",
  limits: { polynomials: rule },
  read(rows) {
    const ink = expressionIn(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const polynomial = ink.replaceAll("−", "-").replace(/\s+/g, "");
    const value = fixtures.get(polynomial);
    return value ? evidence(polynomial, value) : null;
  },
  space: all.map(line),
  cases: [{ name: "primitive, signed and homogeneous quadratics", limits: limits([basic, negative, opposite, homogeneous, scalar, letter]) }],
  smallSpaces: [{ name: "two quadratics with a leading coefficient of two", limits: limits([basic, second]), questions: [line(basic), line(second)] }],
  witnesses: [{ limit: "polynomials", limits: limits([basic]), inside: line(basic), outside: line(homogeneous) }],
  harder: [{ name: "factor out content before finding the roots", easier: line(basic), harder: line(scalar) }],
  examples: [basic, negative, opposite, homogeneous, scalar, letter, ...perfectSquares].map(polynomial => ({
    name: polynomial, rows: line(polynomial), ...evidence(polynomial, fixtures.get(polynomial)!),
  })),
  refusedLimits: [{ name: "noninteger factors", raw: limits(["x^2+x+7"]), problem: "polynomials must be distinct quadratics with integer binomial factors" }],
  refusedRows: [
    { name: "noninteger factors", rows: line("x^2+x+7") },
    { name: "uncollected quadratic", rows: line("x^2+2x+x+2") },
    { name: "three unlike variables", rows: line("2a^2+bz+2z^2") },
  ],
};
