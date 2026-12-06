import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line as withBlank, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

interface Fixture { value: string; expanded?: string; printed?: string }
const fixtures = new Map<string, Fixture>();
const signed = (n: number) => n < 0 ? String(n) : `+${n}`;
const signedText = (n: number) => n < 0 ? `− ${-n}` : `+ ${n}`;
for (const letter of ["a", "b", "p", "x", "y"]) {
  for (const addend of [-9, -8, -7, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    fixtures.set(`(${letter}${signed(addend)})^2`, {
      value: `${letter}^2${signed(2 * addend)}${letter}+${addend ** 2}`, printed: `(${letter} ${signedText(addend)})^2`,
    });
  }
}
const simple = "(p-2)^2";
const twoLetters = "(y+z)^2";
fixtures.set(twoLetters, { value: "y^2+2yz+z^2", printed: "(y + z)^2" });
fixtures.set("(y-z)^2", { value: "y^2-2yz+z^2", printed: "(y − z)^2" });
const conjugate = "(2x+3)(2x-3)";
fixtures.set(conjugate, { value: "4x^2-9", printed: "(2 x + 3) (2 x − 3)" });
const shared = "(x+2)(x-3)";
fixtures.set(shared, { value: "x^2-x-6", printed: "(x + 2) (x − 3)" });
const scaled = "2((x-1)^2+x)";
fixtures.set(scaled, { value: "2x^2-2x+2", expanded: "2x^2-4x+2+2x", printed: "2 ((x − 1)^2 + x)" });
const sixth = "(a^3+2b)(a^3-2b)";
fixtures.set(sixth, { value: "a^6-4b^2", printed: "(a^3 + 2 b) (a^3 − 2 b)" });
const all = [...fixtures.keys()].sort();
// Valid products made by the harness changing the first arithmetic sign.
fixtures.set("(x-2)(x-3)", { value: "x^2-5x+6" });
fixtures.set("2((x+1)^2+x)", { value: "2x^2+6x+2", expanded: "2x^2+4x+2+2x" });
fixtures.set("2((x-1)^2-x)", { value: "2x^2-6x+2", expanded: "2x^2-4x+2-2x" });
fixtures.set("-2((x-1)^2+x)", { value: "-2x^2+2x-2", expanded: "-2x^2+4x-2-2x" });
const line = (expression: string) => withBlank(fixtures.get(expression)?.printed ?? expression);
const limits = (expressions: readonly string[]) => ({ expressions: [...expressions].sort() });
const rule: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 24 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [3], [simple, simple], ["(x+x)^2"], ["(7x+3)(x-2)"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function evidence(expression: string, { value, expanded = value }: Fixture) {
  return { answer: key(value), features: { expressions: expression }, widths: { characters: value.length },
    steps: [`${expression} = ${expanded}`, ...(expanded === value ? [] : [`${expanded} = ${value}`]), value].map(said) };
}

export const polynomialIdentityFacts: ShapeRegistration = {
  id: "poly.expand-identity",
  working: "polynomial-identities",
  limits: { expressions: rule },
  read(rows) {
    const printed = expressionIn(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const expression = printed.replaceAll("−", "-").replace(/\s+/g, "");
    const fixture = fixtures.get(expression);
    return fixture ? evidence(expression, fixture) : null;
  },
  space: all.map(line),
  cases: [{ name: "squares, scaled squares and related products", limits: limits([simple, twoLetters, conjugate, shared, scaled, sixth]) }],
  smallSpaces: [{ name: "two linear binomials to square", limits: limits([simple, "(p+2)^2"]), questions: [line(simple), line("(p+2)^2")] }],
  witnesses: [{ limit: "expressions", limits: limits([simple]), inside: line(simple), outside: line(sixth) }],
  harder: [{ name: "collect an added linear term before scaling", easier: line(simple), harder: line(scaled) }],
  examples: [twoLetters, conjugate, shared, scaled, sixth].map(expression => ({
    name: expression, rows: line(expression), ...evidence(expression, fixtures.get(expression)!),
  })),
  refusedLimits: [{ name: "uncollected square", raw: limits(["(x+x)^2"]), problem: "expressions must be distinct binomial squares, conjugates or products with a shared term" }],
  refusedRows: [
    { name: "uncollected square", rows: line("(x+x)^2") },
    { name: "wrong exponent", rows: line("(x+2)^3") },
    { name: "unrelated binomials", rows: line("(x+1)(y+2)") },
    { name: "invalid outside term", rows: line("2((x-1)^2+y)") },
  ],
};
