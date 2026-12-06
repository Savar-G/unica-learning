import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line as withBlank, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

const line = (product: string) => withBlank(product
  .replaceAll(")(", ") (")
  .replace(/([0-9a-z])(?=[a-z])/g, "$1 ")
  .replace(/\+/g, " + ")
  .replace(/-/g, " − ")
  .replaceAll("( − ", "(− "));

const fixtures = new Map<string, { value: string; middle: string }>();
const signed = (n: number) => n < 0 ? String(n) : `+${n}`;
const linear = (n: number) => n === 1 ? "+x" : n === -1 ? "-x" : `${signed(n)}x`;
const factor = (n: number) => `(x${signed(n)})`;
const constants = [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5];
for (const a of constants) {
  for (const b of constants.filter(value => value >= a)) {
    fixtures.set(factor(a) + factor(b), {
      value: `x^2${a + b ? linear(a + b) : ""}${signed(a * b)}`,
      middle: `x^2${linear(b)}${linear(a)}${signed(a * b)}`,
    });
  }
}
const mixed = "(a+b)(c-d)";
fixtures.set(mixed, { value: "ac-ad+bc-bd", middle: "ac-ad+bc-bd" });
fixtures.set("(a-b)(c-d)", { value: "ac-ad-bc+bd", middle: "ac-ad-bc+bd" });
fixtures.set("(a+b)(c+d)", { value: "ac+ad+bc+bd", middle: "ac+ad+bc+bd" });
const quartic = "(x^2+x+1)(x^2-x+1)";
fixtures.set(quartic, { value: "x^4+x^2+1", middle: "x^4-x^3+x^2+x^3-x^2+x+x^2-x+1" });
const basic = "(x+1)(x+2)";
const cancellation = "(x-1)(x+1)";
const all = [...fixtures.keys()].sort();
// The printed-row harness also flips the first addition sign. The resulting
// quartic is valid algebra, although too wide for the registered layout.
fixtures.set("(x^2-x+1)(x^2-x+1)", {
  value: "x^4-2x^3+3x^2-2x+1", middle: "x^4-x^3+x^2-x^3+x^2-x+x^2-x+1",
});
const limits = (products: readonly string[]) => ({ products: [...products].sort() });
const rule: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 20 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [3], [basic, basic], [basic, "(2+x)(1+x)"], ["(x+x)(a+b)"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function evidence(product: string, { value, middle }: { value: string; middle: string }) {
  return { answer: key(value), features: { products: product }, widths: { characters: value.length },
    steps: [`${product} = ${middle}`, `${middle} = ${value}`, value].map(said) };
}

export const polynomialProductFacts: ShapeRegistration = {
  id: "poly.expand-product",
  working: "polynomial-products",
  limits: { products: rule },
  read(rows) {
    const printed = expressionIn(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const product = printed.replaceAll("−", "-").replace(/\s+/g, "");
    const source = product && fixtures.get(product);
    return source ? evidence(product, source) : null;
  },
  space: all.map(line),
  cases: [{ name: "signed binomials, distinct letters, and a quartic", limits: limits([basic, mixed, quartic, cancellation]) }],
  smallSpaces: [{ name: "two different binomial products", limits: limits([basic, cancellation]), questions: [line(basic), line(cancellation)] }],
  witnesses: [{ limit: "products", limits: limits([basic]), inside: line(basic), outside: line(quartic) }],
  harder: [{ name: "distribute more terms for a quartic", easier: line(basic), harder: line(quartic) }],
  examples: [cancellation, mixed, quartic].map(product => ({ name: product, rows: line(product), ...evidence(product, fixtures.get(product)!) })),
  refusedLimits: [{ name: "terms swapped in both factors", raw: limits([basic, "(2+x)(1+x)"]), problem: "products must not repeat when the factors or terms change order" }],
  refusedRows: [
    { name: "missing factor", rows: line("(x+1)") },
    { name: "uncollected factor", rows: line("(x+x)(y+1)") },
    { name: "four terms in a factor", rows: line("(x+1)(x^2+x+y+1)") },
  ],
};
