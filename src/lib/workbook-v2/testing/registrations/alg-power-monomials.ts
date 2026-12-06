import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line as withBlank, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

interface Fixture { value: string; printed: string }
const fixtures = new Map<string, Fixture>();
const onlyPower = "(2m^3)^2";
const outside = "-3(2z^2)^3";
const signedFraction = "(-1/2p^2)^3";
const product = "(2p)(-2p^2)^3";
const triple = "(-q^2)(2q)^2(3q)^2";
const singleLetter = "(t)^2";
for (const k of [2, 3, 4, 5, 6, 7]) {
  for (const power of [1, 2, 3, 4]) {
    const m = power === 1 ? "m" : `m^${power}`;
    for (const negative of [false, true]) {
      const input = negative ? `(-${k}${m})^2` : `(${k}${m})^2`;
      fixtures.set(input, { value: `${k * k}m^${2 * power}`, printed: `(${negative ? "− " : ""}${k} ${m})^2` });
    }
  }
}
fixtures.set(singleLetter, { value: "t^2", printed: "(t)^2" });
fixtures.set("(-t)^2", { value: "t^2", printed: "(− t)^2" });
for (const sign of [1, -1]) {
  for (const inner of [1, -1]) {
    const prefix = sign === -1 ? "− " : "";
    const neg = inner === -1 ? "− " : "";
    fixtures.set(`${3 * sign}(${2 * inner}z^2)^3`, { value: `${24 * sign * inner}z^6`, printed: `${prefix}3 (${neg}2 z^2)^3` });
    fixtures.set(`(${2 * sign}p)(${2 * inner}p^2)^3`, { value: `${16 * sign * inner}p^7`, printed: `(${prefix}2 p) (${neg}2 p^2)^3` });
  }
  const prefix = sign === -1 ? "− " : "";
  fixtures.set(`(${sign}/2p^2)^3`, { value: `${sign}/8p^6`, printed: `(${prefix}1⁄2 p^2)^3` });
}
fixtures.set(triple, { value: "-36q^6", printed: "(− q^2) (2 q)^2 (3 q)^2" });
const all = [...fixtures.keys()];
fixtures.set("(q^2)(2q)^2(3q)^2", { value: "36q^6", printed: "(q^2) (2 q)^2 (3 q)^2" });
fixtures.set("(-q^2)(-2q)^2(3q)^2", { value: "-36q^6", printed: "(− q^2) (− 2 q)^2 (3 q)^2" });
fixtures.set("(-q^2)(2q)^2(-3q)^2", { value: "-36q^6", printed: "(− q^2) (2 q)^2 (− 3 q)^2" });
const line = (input: string) => withBlank(fixtures.get(input)?.printed ?? input);

const limits = (products: readonly string[]) => ({ products: [...products] });
const rule: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 18 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])] : [],
  bad: [undefined, null, [], [3], [onlyPower, onlyPower], ["(2m)"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function evidence(input: string, { value }: Fixture) {
  return { answer: key(value), features: { products: input }, widths: { characters: value.length },
    steps: [`${input} = ${value}`, value].map(said) };
}
export const monomialPowerFacts: ShapeRegistration = {
  id: "alg.power-monomials",
  working: "monomial-powers",
  limits: { products: rule },
  read(rows) {
    const ink = expressionIn(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const input = ink.replaceAll("−", "-").replaceAll("⁄", "/").replace(/\s+/g, "");
    const found = fixtures.get(input);
    return found ? evidence(input, found) : null;
  },
  space: all.map(line),
  cases: [
    { name: "raise a monomial to a power", limits: limits([onlyPower, singleLetter, outside, product, triple]) },
    { name: "raise a signed fraction to a power", limits: limits([signedFraction, "(1/2p^2)^3"]) },
  ],
  smallSpaces: [{ name: "single powers", limits: limits([onlyPower, singleLetter]), questions: [line(onlyPower), line(singleLetter)] }],
  witnesses: [{ limit: "products", limits: limits([onlyPower]), inside: line(onlyPower), outside: line(product) }],
  harder: [{ name: "include a second factor", easier: line(onlyPower), harder: line(product) }],
  examples: [onlyPower, singleLetter, outside, signedFraction, product, triple].map(input => ({
    name: input, rows: line(input), ...evidence(input, fixtures.get(input)!),
  })),
  refusedLimits: [
    { name: "no exponent", raw: limits(["(a)(2a)"]), problem: "products must include a monomial raised to a power" },
    { name: "repeated product", raw: limits([product, "(-2p^2)^3(2p)"]), problem: "products must not repeat when their factors change order" },
  ],
  refusedRows: [
    { name: "no exponent", rows: line("(a)(2a)") },
    { name: "zero denominator", rows: line("(1/0m)^4") },
    { name: "two letters written twice", rows: line("(aabb)^2") },
  ],
};
