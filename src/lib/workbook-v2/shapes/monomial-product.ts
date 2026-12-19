import type { Answer, Notation } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { monomialNotation, readMonomial, writtenMonomial, type Monomial } from "./monomial";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Question { product: string }
interface Limits { products: string[] }
interface Factors { terms: Monomial[]; grouped: boolean }

function readFactors(product: string): Factors | null {
  if (product.length > 68) return null;
  const grouped = /^\([^()]+\)(?:\([^()]+\)){1,2}$/.test(product);
  const parts = grouped ? [...product.matchAll(/\(([^()]+)\)/g)].map(found => found[1]) : product.split("×");
  if (parts.length < 2 || parts.length > 3) return null;
  const terms: Monomial[] = [];
  for (const [i, part] of parts.entries()) {
    if (!grouped && i > 0 && /^[-−+]/.test(part)) return null;
    const term = readMonomial(part);
    if (!term) return null;
    terms.push(term);
  }
  if (new Set(terms.flatMap(({ powers }) => powers.map(([letter]) => letter))).size > 3) return null;
  return { terms, grouped };
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function answerOf({ product }: Question): Answer {
  const { terms } = readFactors(product)!;
  const coefficient = terms.reduce((product, term) => product * term.coefficient, 1);
  const powers = new Map<string, number>();
  for (const term of terms) for (const [letter, exponent] of term.powers) {
    powers.set(letter, (powers.get(letter) ?? 0) + exponent);
  }
  return key(writtenMonomial({ coefficient, powers: [...powers].sort() }));
}

function answerFromPrint(product: string): Answer | null {
  const expanded = product.replace(/([a-z])\^([2-8])/g, (_, letter, exponent) => letter.repeat(Number(exponent)))
    .replaceAll(")(", ")×(").replace(/([0-9a-z])(?=[a-z])/g, "$1×");
  const at = (letter = "") => valueOf(expanded.replace(/[a-z]/g, found => found === letter ? "2" : "1"));
  const scale = at();
  if (!scale || scale.bottom !== BigInt(1) || scale.top === BigInt(0)) return null;
  const powers: [string, number][] = [];
  for (const letter of [...new Set(expanded.match(/[a-z]/g))].sort()) {
    const found = at(letter);
    if (!found || found.bottom !== BigInt(1) || found.top % scale.top !== BigInt(0)) return null;
    const ratio = found.top / scale.top;
    if (ratio <= BigInt(1) || (ratio & (ratio - BigInt(1))) !== BigInt(0)) return null;
    powers.push([letter, ratio.toString(2).length - 1]);
  }
  return key(writtenMonomial({ coefficient: Number(scale.top), powers }));
}

function identity({ product }: Question): string {
  return readFactors(product)!.terms.map(term => writtenMonomial({ ...term, powers: [...term.powers].sort() })).sort().join("×");
}

function faceOf({ product }: Question) {
  const { terms, grouped } = readFactors(product)!;
  const items = terms.flatMap((term, i): Notation[] => {
    const body = monomialNotation(term);
    if (grouped) return [{ kind: "group", body }];
    return i > 0 ? [{ kind: "sign", sign: "×" }, body] : [body];
  });
  return expressionFace({ kind: "row", items });
}

export const monomialProduct: Shape<Limits, Question> = {
  id: "alg.multiply-monomials",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "products");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.products) || raw.products.length === 0 || raw.products.length > 256) {
      return { ok: false, problem: "products must list from 1 to 256 monomial products" };
    }
    const seen = new Set<string>();
    const products: string[] = [];
    for (const product of raw.products as unknown[]) {
      if (typeof product !== "string" || !readFactors(product)) return { ok: false, problem: "products must each have two or three monomials" };
      const key = identity({ product });
      if (seen.has(key)) return { ok: false, problem: "products must not repeat when the factors change order" };
      seen.add(key);
      products.push(product);
    }
    return { ok: true, limits: { products } };
  },
  ...smallSpace({
    list: ({ products }: Limits) => products.map(product => ({ product })),
    item: question => ({ question, answer: answerOf(question) }),
    width: question => answerOf(question).parts[0].value.length,
    difficulty({ product }) {
      const { terms } = readFactors(product)!;
      const letters = terms.flatMap(term => term.powers.map(([letter]) => letter));
      const signed = terms.some(term => term.coefficient < 0);
      const combine = letters.length > new Set(letters).size;
      const multiLetter = terms.some(term => term.powers.length > 1);
      const work = Number(combine) + 2 * Number(signed) + 4 * Number(multiLetter);
      return work * 100 + terms.length * 10 + terms.reduce((sum, term) => sum + Math.abs(term.coefficient), 0);
    },
  }),
  identity,
  answer: answerOf,
  face: faceOf,
  workedSteps(question) {
    const { terms } = readFactors(question.product)!;
    const numbers = terms.map(term => term.coefficient);
    const coefficient = numbers.reduce((product, number) => product * number, 1);
    const powers = new Map<string, number[]>();
    for (const term of terms) for (const [letter, power] of term.powers) {
      powers.set(letter, [...(powers.get(letter) ?? []), power]);
    }
    const joined = numbers.map(number => number < 0 ? `(${number})` : number).join(" × ");
    const repeated = [...powers].filter(([, list]) => list.length > 1).map(([letter, list]) =>
      `${letter}: ${list.join(" + ")} = ${list.reduce((sum, value) => sum + value, 0)}`);
    const letters = repeated.length ? `Add matching exponents. ${repeated.join(". ")}.`
      : `Keep the different letters: ${[...powers.keys()].sort().join(", ")}.`;
    return [`Multiply coefficients: ${joined} = ${coefficient}.`, letters, answerOf(question).parts[0].value]
      .map(text => ({ text, marks: [] }));
  },
  steps(question) {
    const value = answerOf(question).parts[0].value;
    return [{ text: `${question.product} = ${value}`, marks: [] }, { text: value, marks: [] }];
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const product = printed.replaceAll("−", "-").replace(/\s+/g, "");
    if (!readFactors(product)) return null;
    const answer = answerFromPrint(product);
    return answer ? { question: { product }, answer } : null;
  },
};
