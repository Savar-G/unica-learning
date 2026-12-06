import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

type WorkedTerm = readonly [term: string, value: string];
interface Example { quotient: string; value: string; steps: ReturnType<typeof said>[] }

function example(divisor: string, terms: readonly WorkedTerm[], value: string): Example {
  const numerator = terms.map(([term], index) => index && !term.startsWith("-") ? "+" + term : term).join("");
  return {
    quotient: `(${numerator})/(${divisor})`,
    value,
    steps: [...terms.map(([term, result]) => said(`${term} ÷ (${divisor}) = ${result}`)), said(value)],
  };
}

const two = example("3b", [["12b^3", "4b^2"], ["3b", "1"]], "4b^2+1");
const signed = example("-2ab", [["8a^3b", "-4a^2"], ["-4ab^2", "2b"]], "-4a^2+2b");
const fractional = example("4m", [["-6m^3", "-3/2m^2"], ["4m", "1"]], "-3/2m^2+1");
const four = example("5p", [["5p^4", "p^3"], ["-5p^3", "-p^2"], ["5p^2", "p"], ["-5p", "-1"]], "p^3-p^2+p-1");
const variants = [two, signed, fractional, four];
for (const letter of ["a", "m", "p", "x"]) {
  for (const divisor of [2, 3, 4, 5]) {
    for (const scale of [2, 3, 4, 5]) {
      variants.push(example(divisor + letter, [
        [`${divisor * scale}${letter}^3`, `${scale}${letter}^2`],
        [`-${divisor}${letter}`, "-1"],
      ], `${scale}${letter}^2-1`));
    }
  }
}
const known = new Map(variants.map(fixture => [fixture.quotient, fixture]));
const limits = (examples: readonly Example[]) => ({ quotients: examples.map(({ quotient }) => quotient).sort() });
const rule: LimitRule = {
  values: fc.subarray([...known.keys()].sort(), { minLength: 1, maxLength: 18 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (first, second) => Array.isArray(first) && Array.isArray(second) ? [...new Set([...first, ...second])].sort() : [],
  bad: [undefined, null, [], [false], [two.quotient, two.quotient], ["(2x+3z)/(2x)"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const rowsOf = ({ quotient }: Example) => {
  const parts = (term: string) => (term.match(/\d+|[a-z](?:\^[2-8])?|[+-]/g) ?? [])
    .join(" ").replaceAll("-", "−");
  const [numerator, divisor] = quotient.slice(1, -1).split(")/(");
  return line(`(${parts(numerator)})⁄(${parts(divisor)})`);
};
// The harness can change the first printed plus to a minus.
const signFlipped = [
  example("3b", [["12b^3", "4b^2"], ["-3b", "-1"]], "4b^2-1"),
  example("4m", [["-6m^3", "-3/2m^2"], ["-4m", "-1"]], "-3/2m^2-1"),
  example("5p", [["5p^4", "p^3"], ["-5p^3", "-p^2"], ["-5p^2", "-p"], ["-5p", "-1"]], "p^3-p^2-p-1"),
];
for (const fixture of signFlipped) known.set(fixture.quotient, fixture);

export const polynomialQuotientFacts: ShapeRegistration = {
  id: "poly.divide-monomial",
  working: "polynomial-quotients",
  limits: { quotients: rule },
  read(rows) {
    const printed = expressionIn(rows);
    if (!printed || /\d\s+\d/.test(printed)) return null;
    const expression = printed.replaceAll("⁄", "/").replaceAll("−", "-").replace(/\s+/g, "");
    const fixture = known.get(expression);
    if (!fixture) return null;
    return {
      answer: key(fixture.value),
      features: { quotients: fixture.quotient },
      widths: { characters: fixture.value.length },
      steps: fixture.steps,
    };
  },
  space: variants.map(rowsOf),
  cases: [{ name: "integer and exact fractional polynomial quotients", limits: limits([two, signed, fractional, four]) }],
  smallSpaces: [{ name: "two different term counts", limits: limits([two, four]), questions: [two, four].map(rowsOf) }],
  witnesses: [{ limit: "quotients", limits: limits([two]), inside: rowsOf(two), outside: rowsOf(signed) }],
  harder: [{ name: "divide four terms one by one", easier: rowsOf(two), harder: rowsOf(four) }],
  examples: [two, signed, fractional, four].map(fixture => ({
    name: fixture.quotient, rows: rowsOf(fixture), answer: key(fixture.value), steps: fixture.steps,
  })),
  refusedRows: [
    { name: "a remaining letter in a denominator", rows: line("(2x+3z)⁄(2x)") },
    { name: "like terms in a numerator", rows: line("(2x+3x)⁄(2x)") },
    { name: "zero divisor", rows: line("(2x+3x^2)⁄(0x)") },
  ],
  refusedLimits: [{
    name: "a remaining letter in a denominator",
    raw: { quotients: ["(2x+3z)/(2x)"] },
    problem: "quotients must be sorted, unique, and cancel every divisor variable in every term",
  }],
};
