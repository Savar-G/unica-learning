import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

// The nine printed patterns of the expansion topic, each with the collected product as a formula in n, worked by hand.
const names = ["monomial-power", "square-or-conjugates", "two-binomials", "group-square", "cube", "cube-product", "pair-conjugates", "common-expression", "paired-cubes"] as const;
type Name = (typeof names)[number];

/** The pieces of a collected polynomial, as [coefficient, letters]. */
const poly = (...terms: [number, string][]): string =>
  terms.map(([c, letters], i) => (c < 0 ? "-" : i === 0 ? "" : "+") + (Math.abs(c) === 1 && letters ? "" : String(Math.abs(c))) + letters).join("");

interface Case { printed: string; value: string }
const cases: Record<Name, (n: number) => Case> = {
  "monomial-power": n => ({ printed: `(− ${n} x^2 y)^3`, value: poly([-(n ** 3), "x^6y^3"]) }),
  "square-or-conjugates": n => n % 2
    ? { printed: `(x + ${n} y)^2`, value: poly([1, "x^2"], [2 * n, "xy"], [n * n, "y^2"]) }
    : { printed: `(x + ${n} y) (x − ${n} y)`, value: poly([1, "x^2"], [-(n * n), "y^2"]) },
  "two-binomials": n => ({ printed: `(${n} x + y) (x + ${n + 1} y)`, value: poly([n, "x^2"], [n * (n + 1) + 1, "xy"], [n + 1, "y^2"]) }),
  "group-square": n => ({ printed: `(x + y + ${n})^2`, value: poly([1, "x^2"], [2, "xy"], [1, "y^2"], [2 * n, "x"], [2 * n, "y"], [n * n, ""]) }),
  cube: n => ({ printed: `(x − ${n} y)^3`, value: poly([1, "x^3"], [-3 * n, "x^2y"], [3 * n * n, "xy^2"], [-(n ** 3), "y^3"]) }),
  "cube-product": n => ({ printed: `(x − ${n} y) (x^2 + ${n} x y + ${n * n} y^2)`, value: poly([1, "x^3"], [-(n ** 3), "y^3"]) }),
  "pair-conjugates": n => ({
    printed: `(x + ${n}) (x + ${n + 1}) (x − ${n}) (x − ${n + 1})`,
    value: poly([1, "x^4"], [-(n * n + (n + 1) ** 2), "x^2"], [(n * (n + 1)) ** 2, ""]),
  }),
  "common-expression": n => ({
    printed: `x (x + ${2 * n}) (x + ${n - 1}) (x + ${n + 1})`,
    value: poly([1, "x^4"], [4 * n, "x^3"], [5 * n * n - 1, "x^2"], [2 * n * (n * n - 1), "x"]),
  }),
  "paired-cubes": n => ({ printed: `(x − ${n} y)^3 (x + ${n} y)^3`, value: poly([1, "x^6"], [-3 * n * n, "x^4y^2"], [3 * n ** 4, "x^2y^4"], [-(n ** 6), "y^6"]) }),
};

const worked: Record<Name, (n: number) => string> = {
  "monomial-power": n => `(-${n})^3(x^2)^3y^3`,
  "square-or-conjugates": n => n % 2 ? `x^2+2x(${n}y)+(${n}y)^2` : `x^2-(${n}y)^2`,
  "two-binomials": n => `${n}x^2+${n * (n + 1)}xy+xy+${n + 1}y^2`,
  "group-square": n => `(x+y)^2+${n + n}(x+y)+${n ** 2}`,
  cube: n => `x^3-3x^2(${n}y)+3x(${n}y)^2-(${n}y)^3`,
  "cube-product": n => `x^3-(${n}y)^3`,
  "pair-conjugates": n => `(x^2-${n ** 2})(x^2-${(n + 1) ** 2})`,
  "common-expression": n => {
    const repeated = `x^2+${n + n}x`;
    return `(${repeated})(${repeated}+${(n - 1) * (n + 1)})`;
  },
  "paired-cubes": n => `(x^2-${n ** 2}y^2)^3`,
};

const lookup = new Map<string, { form: Name; n: number; value: string }>();
for (const form of names) {
  for (let n = 2; n <= 18; n++) {
    const { printed, value } = cases[form](n);
    lookup.set(printed, { form, n, value });
  }
}
const plain = (printed: string) => printed.replaceAll("−", "-").replace(/\s+/g, "");
const rowsOf = (form: Name, n: number): Rows => line(cases[form](n).printed);
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
function steps(text: string, form: Name, n: number, value: string) {
  const middle = worked[form](n);
  return [`${text} = ${middle}`, `${middle} = ${value}`, value].map(said);
}

const all = { form: "any", n: { min: 2, max: 18 } };
const example = (form: Name, n: number) => {
  const { printed, value } = cases[form](n);
  return { name: `${form}, n = ${n}`, rows: line(printed), answer: key(value), steps: steps(plain(printed), form, n, value) };
};

export const polynomialFormsFacts: ShapeRegistration = {
  id: "poly.expand-forms",
  working: "polynomial-identities",
  limits: { form: choiceLimit(names, "any"), n: rangeLimit(2, 18) },
  read(rows) {
    const printed = expressionIn(rows);
    const found = printed === null ? undefined : lookup.get(printed);
    if (!found) return null;
    const { value, form, n } = found;
    const text = plain(printed ?? "");
    return {
      answer: key(value),
      features: { form: found.form, n: found.n },
      widths: { characters: value.length },
      steps: steps(text, form, n, value),
    };
  },
  space: [...lookup.keys()].map(line),
  cases: [
    { name: "single-term powers", limits: { form: "monomial-power", n: { min: 2, max: 18 } } },
    { name: "all nine forms", limits: all },
    { name: "cubes only", limits: { form: "cube", n: { min: 2, max: 6 } } },
    { name: "a square or a pair of conjugates", limits: { form: "square-or-conjugates", n: { min: 2, max: 3 } } },
    { name: "more single-term powers", limits: { form: "monomial-power", n: { min: 4, max: 11 } } },
  ],
  smallSpaces: [{ name: "two cubes", limits: { form: "cube", n: { min: 2, max: 3 } }, questions: [rowsOf("cube", 2), rowsOf("cube", 3)] }],
  witnesses: [
    { limit: "form", limits: { form: "cube", n: { min: 2, max: 18 } }, inside: rowsOf("cube", 5), outside: rowsOf("group-square", 5) },
    { limit: "n", limits: { form: "any", n: { min: 5, max: 8 } }, inside: rowsOf("cube", 5), outside: rowsOf("cube", 2) },
  ],
  harder: [
    { name: "a cube against a square of two terms and a number", easier: rowsOf("group-square", 4), harder: rowsOf("cube", 4) },
    { name: "a cube against two cubes multiplied", easier: rowsOf("cube", 9), harder: rowsOf("paired-cubes", 2) },
  ],
  examples: [example("monomial-power", 2), example("square-or-conjugates", 3), example("cube-product", 4), example("common-expression", 2), example("paired-cubes", 3)],
  refusedLimits: [
    { name: "a form that is not listed", raw: { ...all, form: "quartic" }, problem: `form must be ${[...names, "any"].map(name => `"${name}"`).join(" or ")}` },
    { name: "a number past the range", raw: { ...all, n: { min: 2, max: 19 } }, problem: "n must be from 2 to 18" },
  ],
  refusedRows: [
    { name: "a cube with another exponent", rows: line("(x − 2 y)^4") },
    { name: "a number outside the range", rows: line("(x − 19 y)^3") },
    { name: "a different product", rows: line("(x − 2 y) (x + 3 y)") },
  ],
};
