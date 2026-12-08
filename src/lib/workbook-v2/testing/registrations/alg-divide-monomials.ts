import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line as withBlank, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

const fixtures = new Map<string,string>();
const term = (letter: string, exponent: number) => exponent === 1 ? letter : `${letter}^${exponent}`;
for (const x of ["a","x"]) for (const a of [1,2,3,4,5,6,7,8]) for (const b of [1,2,3,4,5,6,7,8]) {
  const diff = a-b;
  if (diff) fixtures.set(`(${term(x,a)})/(${term(x,b)})`, diff < 0 ? "1/" + term(x,-diff) : term(x,diff));
}
const reciprocal = "(x^3)/(x^7)";
const integer = "(12a^6b^3)/(3a^2b)";
fixtures.set(integer,"4a^4b^2");
const residual = "(6a^2b^4)/(10a^3b)";
fixtures.set(residual,"3b^3/(5a)");
const fraction = "((3/4)x^4)/((-3/5)x^2)";
fixtures.set(fraction,"-5/4x^2");
const all = [...fixtures.keys()].sort();
const line = (quotient: string) => withBlank(quotient.replace(/([0-9a-z)])(?=[a-z])/g, "$1 ").replace(/-/g,"− "));
const limits = (quotients: readonly string[]) => ({ quotients: [...quotients].sort() });
const limit: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 24 }),
  allows: (feature, value) => Array.isArray(value) && value.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [2], [reciprocal,reciprocal], ["(x^2)/(0x)"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
function evidence(quotient: string, value: string) {
  return { answer: key(value), features: { quotients: quotient }, widths: { characters: value.length },
    steps: [`${quotient} = ${value}`, value].map(said) };
}

export const monomialDivisionFacts: ShapeRegistration = {
  id: "alg.divide-monomials",
  working: "monomial-division",
  limits: { quotients: limit },
  read(rows) {
    const ink = expressionIn(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const quotient = ink.replaceAll("−","-").replaceAll("⁄","/").replace(/\s+/g,"");
    const value = fixtures.get(quotient);
    return value ? evidence(quotient, value) : null;
  },
  space: all.map(line),
  cases: [{ name: "signed and unsigned quotients", limits: limits([reciprocal, integer, residual, fraction]) }],
  smallSpaces: [{ name: "remaining powers in both positions", limits: limits([reciprocal, "(x^7)/(x^3)"]), questions: [line(reciprocal),line("(x^7)/(x^3)")] }],
  witnesses: [{ limit: "quotients", limits: limits([reciprocal]), inside: line(reciprocal), outside: line(residual) }],
  harder: [{ name: "divide signed rational coefficients", easier: line(reciprocal), harder: line(fraction) }],
  examples: [reciprocal,integer,residual,fraction].map(quotient => ({
    name: quotient, rows: line(quotient), ...evidence(quotient, fixtures.get(quotient)!),
  })),
  refusedLimits: [{ name: "zero divisor", raw: limits(["(x^2)/(0x)"]), problem: "quotients must contain distinct pairs of monomials with nonzero coefficients" }],
  refusedRows: [
    { name: "zero divisor", rows: line("(x^2)/(0x)") },
    { name: "binomial numerator", rows: line("(x^2+2x)/(3x)") },
    { name: "unreduced coefficient", rows: line("((2/4)x^2)/(3x)") },
  ],
};
