import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line as withBlank, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

const fixtures = new Map<string, string>();
for (const a of [2,3,4,5,6,7,8,9]) for (const b of [2,3,4,5,6,7,8,9]) {
  fixtures.set(`${a}a×${b}b`, `${a*b}ab`);
}
const basic = "2a×3b";
const unit = "a×2b";
fixtures.set(unit, "2ab");
const square = "3m^2×5m^8";
fixtures.set(square, "15m^10");
const negative = "(-2x^2)(3x^3)(-4x)";
fixtures.set(negative, "24x^6");
const combined = "(-2a^2b)(3ab^2)";
fixtures.set(combined, "-6a^3b^3");
const all = [...fixtures.keys()].sort();
for (const value of [basic, unit, square, "3a×2b"]) fixtures.set("-" + value, "-" + fixtures.get(value)!);
const line = (product: string) => withBlank(product.replaceAll(")(", ") (").replaceAll("×", " × ")
  .replace(/([0-9a-z])(?=[a-z])/g, "$1 ").replaceAll("-", "− "));
const limits = (products: readonly string[]) => ({ products: [...products].sort() });
const limit: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 24 }),
  allows: (feature, value) => Array.isArray(value) && value.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [2], [basic, basic], [basic, "3b×2a"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function evidence(product: string, value: string) {
  return { answer: key(value), features: { products: product }, widths: { characters: value.length },
    steps: [`${product} = ${value}`, value].map(said) };
}

export const monomialProductFacts: ShapeRegistration = {
  id: "alg.multiply-monomials",
  working: "monomial-products",
  limits: { products: limit },
  read(rows) {
    const ink = expressionIn(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const product = ink.replaceAll("−", "-").replace(/\s+/g, "");
    const value = fixtures.get(product);
    return value ? evidence(product, value) : null;
  },
  space: all.map(line),
  cases: [{ name: "signed and unsigned products", limits: limits([basic, unit, square, negative, combined]) }],
  smallSpaces: [{ name: "multiply two distinct pairs", limits: limits([basic, "3a×2b"]), questions: [line(basic), line("3a×2b")] }],
  witnesses: [{ limit: "products", limits: limits([basic]), inside: line(basic), outside: line(combined) }],
  harder: [{ name: "combine powers across signed factors", easier: line(basic), harder: line(combined) }],
  examples: [basic, unit, square, negative, combined].map(product => ({
    name: product, rows: line(product), ...evidence(product, fixtures.get(product)!),
  })),
  refusedLimits: [{ name: "same factors in different order", raw: limits([basic, "3b×2a"]), problem: "products must not repeat when the factors change order" }],
  refusedRows: [
    { name: "addition", rows: line("2a+3b") },
    { name: "more than three factors", rows: line("(2a)(3a)(4b)(5b)") },
    { name: "multiple powers of the same letter in one factor", rows: line("2aa×3b") },
  ],
};
