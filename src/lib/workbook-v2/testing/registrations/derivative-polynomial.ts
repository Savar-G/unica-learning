import fc from "fast-check";
import type { Answer } from "../../contract";
import { DERIVATIVE_OPERATOR } from "../../shapes/polynomial-derivative-read";
import { expressionIn, line, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function printed(polynomial: string): string {
  return polynomial.replace(/([1-9])x/g, "$1 x").replace(/^-/g, "− ")
    .replace(/([0-9x])-/g, "$1 − ").replace(/\+/g, " + ");
}

function evidence(polynomial: string) {
  if (!/^-?(?:[1-9]?x(?:\^[2-6])?|[1-9])(?:[+-](?:[1-9]?x(?:\^[2-6])?|[1-9])){0,3}$/.test(polynomial)) return null;
  const inputs = polynomial.match(/[+-]?[^+-]+/g) ?? [];
  const changes: string[] = [];
  const parts: string[] = [];
  let highest = 7;
  for (const input of inputs) {
    const monomial = /^([+-]?)([1-9]?)x(?:\^([2-6]))?$/.exec(input);
    const power = monomial ? Number(monomial[3] ?? 1) : 0;
    if (power >= highest || monomial?.[2] === "1") return null;
    highest = power;
    const scale = monomial ? Number(monomial[2] || 1) * power : 0;
    const sign = monomial?.[1] === "-" ? "-" : "";
    const rest = power > 2 ? `x^${power - 1}` : power === 2 ? "x" : "";
    const change = sign + (scale === 1 && rest ? "" : scale) + rest;
    changes.push(`d/dx(${input.replace(/^\+/, "")}) = ${change}`);
    if (power > 0) parts.push(!sign && parts.length ? "+" + change : change);
  }
  const answer = parts.join("") || "0";
  return { answer: key(answer), features: { polynomials: polynomial }, widths: { characters: answer.length }, steps: [...changes, answer].map(said) };
}

const monomials = Array.from({ length: 5 }, (_, i) => [`2x^${i + 2}`, `-4x^${i + 2}`]).flat();
const simple = "2x^5";
const other = "-4x^6";
const mixed = "2x^4-3x^2+4x-7";
const negative = "-3x^4+2x^2-x+5";
const all = [...monomials, "8", "x", mixed, negative, "x^4+2x^2+5x+4"].sort();
const limits = (polynomials: readonly string[]) => ({ polynomials: [...polynomials].sort() });
const rule: LimitRule = {
  values: fc.subarray(all, { minLength: 1 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [2], [simple, simple], ["x^4+2x^4"]],
};
const rows = (polynomial: string) => line(`d⁄(d x) (${printed(polynomial)})`);

export const polynomialDerivativeRegistration: ShapeRegistration = {
  id: "derivative.polynomial",
  working: "polynomial-derivative",
  limits: { polynomials: rule },
  read(rows) {
    const ink = DERIVATIVE_OPERATOR.exec(expressionIn(rows) ?? "")?.[1];
    if (!ink) return null;
    const polynomial = ink.replaceAll("−", "-").replaceAll(" ", "");
    return printed(polynomial) === ink ? evidence(polynomial) : null;
  },
  space: all.map(rows),
  cases: [{ name: "monomials, a constant and signed polynomials", limits: limits(all) }],
  smallSpaces: [{ name: "two powers to differentiate", limits: limits([simple, other]), questions: [rows(other), rows(simple)] }],
  witnesses: [{ limit: "polynomials", limits: limits([simple]), inside: rows(simple), outside: rows(mixed) }],
  harder: [{ name: "differentiate each separate term", easier: rows(other), harder: rows(mixed) }],
  examples: [
    { name: "a negative middle term and a constant", rows: rows(mixed), answer: key("8x^3-6x+4"),
      steps: ["d/dx(2x^4) = 8x^3", "d/dx(-3x^2) = -6x", "d/dx(4x) = 4", "d/dx(-7) = 0", "8x^3-6x+4"].map(said) },
    { name: "a single power", rows: rows(other), answer: key("-24x^5"), steps: ["d/dx(-4x^6) = -24x^5", "-24x^5"].map(said) },
  ],
  refusedLimits: [{ name: "repeated power", raw: limits(["x^4-2x^4"]), problem: "polynomials must be sorted, distinct and collected in descending powers of x" }],
  refusedRows: [
    { name: "uncollected powers", rows: rows("x^4-2x^4") },
    { name: "out of range power", rows: rows("x^7") },
    { name: "a different variable", rows: line("d⁄(d x) (3 y^4)") },
    { name: "the polynomial without the operator", rows: line(printed("x^4+2x^2")) },
  ],
};
