import type { Answer, Notation } from "../contract";
import { expressionFace } from "./fraction";
import { readPolynomialDerivative } from "./polynomial-derivative-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Term { coefficient: number; degree: number }
interface Question { polynomial: string }
interface Limits { polynomials: string[] }

function termsOf(polynomial: string): Term[] | null {
  const parts = polynomial.match(/[+-]?[^+-]+/g) ?? [];
  if (parts.length === 0 || parts.length > 4 || parts.join("") !== polynomial) return null;
  const terms: Term[] = [];
  for (const part of parts) {
    const found = /^([+-]?)([1-9])?(x(?:\^([2-6]))?)?$/.exec(part);
    if (!found) return null;
    const [, sign, digits, variable, exponent] = found;
    if ((!digits && !variable) || (digits === "1" && variable) || (!terms.length && sign === "+")) return null;
    const degree = variable ? Number(exponent ?? 1) : 0;
    if (terms.length && terms[terms.length - 1].degree <= degree) return null;
    terms.push({ coefficient: (sign === "-" ? -1 : 1) * Number(digits ?? 1), degree });
  }
  return terms;
}

function termText({ coefficient, degree }: Term, first = true): string {
  if (coefficient === 0) return "0";
  const sign = coefficient < 0 ? "-" : first ? "" : "+";
  const magnitude = Math.abs(coefficient);
  const variable = degree === 0 ? "" : degree === 1 ? "x" : `x^${degree}`;
  return sign + (magnitude === 1 && variable ? "" : magnitude) + variable;
}

const differentiate = ({ coefficient, degree }: Term): Term => ({
  coefficient: coefficient * degree,
  degree: Math.max(0, degree - 1),
});

const source = ({ polynomial }: Question) => termsOf(polynomial)!;

function answer(question: Question): Answer {
  const values = source(question).filter(term => term.degree > 0).map(differentiate);
  const value = values.map((term, i) => termText(term, i === 0)).join("") || "0";
  return { parts: [{ name: "answer", kind: "simplified-expression", value }] };
}

function notation(question: Question): Notation {
  const x = { kind: "var", name: "x" } as const;
  const number = (n: number) => ({ kind: "num", text: String(n) } as const);
  const items = source(question).flatMap(({ coefficient, degree }, i): Notation[] => {
    const term: Notation[] = [];
    if (coefficient < 0 || i > 0) term.push({ kind: "sign", sign: coefficient < 0 ? "−" : "+" });
    if (Math.abs(coefficient) !== 1 || degree === 0) term.push(number(Math.abs(coefficient)));
    if (degree === 1) term.push(x);
    if (degree > 1) term.push({ kind: "power", base: x, exponent: number(degree) });
    return term;
  });
  return items.length === 1 ? items[0] : { kind: "row", items };
}

/**
 * The operator is part of the expression, which is one token of the line: without it "x" and "8" would read as
 * "x = □" and "8 = □". Typst draws d over dx, then the polynomial in brackets.
 */
const operator = (question: Question): Notation => ({
  kind: "row",
  items: [
    { kind: "frac", form: "stacked", num: { kind: "var", name: "d" }, den: { kind: "row", items: [{ kind: "var", name: "d" }, { kind: "var", name: "x" }] } },
    { kind: "group", body: notation(question) },
  ],
});

export const polynomialDerivative: Shape<Limits, Question> = {
  id: "derivative.polynomial",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "polynomials");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    const polynomials = raw.polynomials;
    if (!Array.isArray(polynomials) || polynomials.length < 1 || polynomials.length > 100) {
      return { ok: false, problem: "polynomials must contain 1 to 100 questions" };
    }
    for (const [i, polynomial] of polynomials.entries()) {
      if (typeof polynomial !== "string" || !termsOf(polynomial) || (i > 0 && polynomials[i - 1] >= polynomial)) {
        return { ok: false, problem: "polynomials must be sorted, distinct and collected in descending powers of x" };
      }
    }
    return { ok: true, limits: { polynomials: [...polynomials] } };
  },
  ...smallSpace({
    list: ({ polynomials }: Limits) => polynomials.map(polynomial => ({ polynomial })),
    item: question => ({ question, answer: answer(question) }),
    difficulty: question => source(question).length * 10 + source(question)[0].degree,
    width: question => answer(question).parts[0].value.length,
  }),
  face: question => expressionFace(operator(question)),
  answer,
  solveAgain: readPolynomialDerivative,
  steps(question) {
    const lines = source(question).map(term => `d/dx(${termText(term)}) = ${termText(differentiate(term))}`);
    return [...lines, answer(question).parts[0].value].map(text => ({ text, marks: [] }));
  },
};
