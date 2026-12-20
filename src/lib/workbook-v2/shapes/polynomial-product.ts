import type { Answer, Notation } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Term { coefficient: number; letters: string }
interface Question { product: string }
interface Limits { products: string[] }

const MAX_PRODUCTS = 256;

function readFactor(text: string): Term[] | null {
  const monomial = /([+-]?)([1-9]?)([a-z](?:[a-z]|\^2)?)?/gy;
  const terms: Term[] = [];
  while (monomial.lastIndex < text.length) {
    const start = monomial.lastIndex;
    const matched = monomial.exec(text);
    if (!matched) return null;
    const [, sign, digits, variables = ""] = matched;
    if ((digits === "1" && variables) || /^([a-z])\1$/.test(variables) || (!digits && !variables) || (!sign && start > 0) || (start === 0 && sign === "+")) return null;
    const letters = variables.replace(/([a-z])\^2/g, "$1$1");
    const monomialKey = [...letters].sort().join("");
    if (terms.some(term => [...term.letters].sort().join("") === monomialKey)) return null;
    terms.push({ coefficient: (sign === "-" ? -1 : 1) * Number(digits || "1"), letters });
  }
  return terms.length >= 2 && terms.length <= 3 ? terms : null;
}

const splitProduct = (text: string) => /^\(([^()]+)\)\(([^()]+)\)$/.exec(text)?.slice(1);

function readProduct(text: string): [Term[], Term[]] | null {
  if (text.length > 40) return null;
  const factors = splitProduct(text);
  if (!factors) return null;
  const a = readFactor(factors[0]), b = readFactor(factors[1]);
  return a && b && new Set([...a, ...b].flatMap(term => [...term.letters])).size <= 4 ? [a, b] : null;
}

function termText({ coefficient, letters }: Term, first: boolean): string {
  const sign = coefficient < 0 ? "-" : first ? "" : "+";
  const magnitude = Math.abs(coefficient);
  const written = letters.replace(/([a-z])\1+/g, letters => letters[0] + "^" + letters.length);
  return sign + (magnitude === 1 && written ? "" : magnitude) + written;
}

function collected(terms: readonly Term[]): string {
  const sorted = terms.filter(term => term.coefficient !== 0).sort((a, b) =>
    b.letters.length - a.letters.length || (a.letters < b.letters ? -1 : a.letters > b.letters ? 1 : 0));
  return sorted.map((term, i) => termText(term, i === 0)).join("") || "0";
}

const number = (n: number): Notation => ({ kind: "num", text: String(n) });
const variable = (name: string): Notation => ({ kind: "var", name });

function factorNotation(terms: readonly Term[]): Notation {
  const items = terms.flatMap(({ letters, coefficient }, index): Notation[] => {
    const result: Notation[] = [];
    const negative = coefficient < 0;
    if (negative || index > 0) result.push({ kind: "sign", sign: negative ? "−" : "+" });
    const magnitude = Math.abs(coefficient);
    if (magnitude !== 1 || !letters) result.push(number(magnitude));
    if (letters.length === 2 && letters[0] === letters[1]) {
      result.push({ kind: "power", base: variable(letters[0]), exponent: number(2) });
    } else {
      result.push(...[...letters].map(variable));
    }
    return result;
  });
  return { kind: "group", body: { kind: "row", items } };
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function expand([a, b]: [Term[], Term[]]): Term[] {
  return a.flatMap(left => b.map(right => ({
    coefficient: left.coefficient * right.coefficient,
    letters: [...left.letters, ...right.letters].sort().join(""),
  })));
}

function answerOf({ product }: Question): Answer {
  const coefficients = new Map<string, number>();
  for (const { coefficient, letters } of expand(readProduct(product)!)) {
    coefficients.set(letters, (coefficients.get(letters) ?? 0) + coefficient);
  }
  return key(collected([...coefficients].map(([letters, coefficient]) => ({ coefficient, letters }))));
}

function item(question: Question) {
  return { question, answer: answerOf(question) };
}

function readExpansion(product: string): Answer | null {
  if (!readProduct(product)) return null;
  const letters = [...new Set(product.match(/[a-z]/g))].sort();
  const base = BigInt(2048);
  const values = new Map(letters.map((letter, i) => [letter, base ** BigInt(5 ** i)]));
  const numeric = product.replace(/([a-z])\^2/g, "$1$1")
    .replace(/([\da-z])(?=[a-z])/g, "$1×").replace(")(", ")×(")
    .replace(/[a-z]/g, letter => String(values.get(letter)));
  const computed = valueOf(numeric);
  if (!computed || computed.bottom !== BigInt(1)) return null;
  const terms: Term[] = [];
  let remaining = computed.top;
  for (let index = 0; remaining !== BigInt(0); index++) {
    const residue = remaining % base;
    const coefficient = (residue + base + base / BigInt(2)) % base - base / BigInt(2);
    remaining = (remaining - coefficient) / base;
    if (coefficient === BigInt(0)) continue;
    const monomial = letters.map((letter, i) => letter.repeat(Math.floor(index / 5 ** i) % 5)).join("");
    terms.push({ coefficient: Number(coefficient), letters: monomial });
  }
  return key(collected(terms));
}

function identity({ product }: Question): string {
  return readProduct(product)!.map(factor =>
    collected(factor.map(term => ({ ...term, letters: [...term.letters].sort().join("") })))).sort().join(")(");
}

export const polynomialProduct: Shape<Limits, Question> = {
  id: "poly.expand-product",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "products");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.products) || raw.products.length === 0 || raw.products.length > MAX_PRODUCTS) {
      return { ok: false, problem: "products must list from 1 to 256 products" };
    }
    const products: string[] = [];
    const seen = new Set<string>();
    for (const product of raw.products as unknown[]) {
      if (typeof product !== "string" || !readProduct(product)) {
        return { ok: false, problem: "products must each have two collected polynomials of two or three terms" };
      }
      const key = identity({ product });
      if (seen.has(key)) return { ok: false, problem: "products must not repeat when the factors or terms change order" };
      seen.add(key);
      products.push(product);
    }
    return { ok: true, limits: { products } };
  },
  ...smallSpace({
    list: ({ products }: Limits) => products.map(product => ({ product })),
    item,
    difficulty({ product }) {
      const [a, b] = readProduct(product)!;
      return a.length * b.length * 100 + [...a, ...b].reduce((sum, { coefficient }) => sum + Math.abs(coefficient) + Number(coefficient < 0), 0);
    },
    width: question => answerOf(question).parts[0].value.length,
  }),
  identity,
  answer: answerOf,
  face: ({ product }) => expressionFace({ kind: "row", items: readProduct(product)!.map(factorNotation) }),
  workedSteps(question) {
    const [first, second] = readProduct(question.product)!;
    const arranged = [first, second].map(factor => `(${collected(factor)})`).join("");
    const lines = first.map(term => {
      const products = expand([[term], second]).map((product, i) => termText(product, i === 0)).join("");
      return `Multiply ${termText(term, true)} by every term: ${products}`;
    });
    const answer = answerOf(question).parts[0].value;
    const reordered = question.product !== arranged;
    const steps = reordered && first.length === 3
      ? [`Order the terms: ${arranged}`,
        `Distribute: ${expand(readProduct(arranged)!).map((term, i) => termText(term, i === 0)).join("")}`,
        `Collect like terms: ${answer}`, answer]
      : [...(reordered ? [`Order the terms: ${arranged}`] : []), ...lines, `Collect like terms: ${answer}.`, answer];
    return steps.map(text => ({ text, marks: [] }));
  },
  steps(question) {
    const value = answerOf(question).parts[0].value;
    const distributed = expand(readProduct(question.product)!).map((term, i) => termText(term, i === 0)).join("");
    return [`${question.product} = ${distributed}`, `${distributed} = ${value}`, value].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const product = printed.replaceAll("−", "-").replace(/\s+/g, "");
    const answer = product && readExpansion(product);
    return product && answer ? { question: { product }, answer } : null;
  },
};
