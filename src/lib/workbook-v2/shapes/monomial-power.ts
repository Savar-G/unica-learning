import type { Answer, Notation } from "../contract";
import { expressionFace, fraction, multiply, stackedFraction, type Fraction } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { monomialNotation, readMonomial, writtenMonomial, type Powers } from "./monomial";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Question { product: string }
interface Limits { products: string[] }
interface Factor { top: number; bottom: number; powers: Powers; exponent: number }
interface Product { outer: number; factors: Factor[] }

function readProduct(product: string): Product | null {
  if (product.length > 72) return null;
  const prefix = /^-?[2-9](?=\()/.exec(product)?.[0] ?? "";
  const token = /\(([^()]+)\)(?:\^([2-5]))?/gy;
  token.lastIndex = prefix.length;
  const factors: Factor[] = [];
  while (token.lastIndex < product.length) {
    const group = token.exec(product);
    if (!group || factors.length === 3) return null;
    const [, body, power] = group;
    const ratio = /^(-?[1-9])\/([2-9])([a-z].*)$/.exec(body);
    const monomial = readMonomial(ratio ? ratio[3] : body);
    if (!monomial || Math.abs(monomial.coefficient) > 9 || monomial.powers.some(([, p]) => p > 4)) return null;
    if (ratio && fraction(Number(ratio[1]), Number(ratio[2])).bottom !== Number(ratio[2])) return null;
    factors.push({
      top: ratio ? Number(ratio[1]) : monomial.coefficient,
      bottom: ratio ? Number(ratio[2]) : 1,
      powers: monomial.powers,
      exponent: Number(power ?? 1),
    });
  }
  if (!factors.some(factor => factor.exponent > 1) || factors.filter(factor => factor.exponent === 1).length > 1) return null;
  if (new Set(factors.flatMap(factor => factor.powers.map(([letter]) => letter))).size > 3) return null;
  return { outer: Number(prefix || 1), factors };
}

function answerKey({ top, bottom }: Fraction, powers: Powers): Answer {
  const value = bottom === 1 ? writtenMonomial({ coefficient: top, powers }) :
    `${top}/${bottom}${writtenMonomial({ coefficient: 1, powers })}`;
  return { parts: [{ name: "answer", kind: "simplified-expression", value }] };
}

function answer({ product }: Question): Answer {
  const { outer, factors } = readProduct(product)!;
  let coefficient = fraction(outer, 1);
  const powers = new Map<string, number>();
  for (const { top, bottom, powers: bases, exponent } of factors) {
    coefficient = multiply(coefficient, fraction(top ** exponent, bottom ** exponent));
    for (const [letter, power] of bases) powers.set(letter, (powers.get(letter) ?? 0) + power * exponent);
  }
  return answerKey(coefficient, [...powers].sort());
}

function answerFromPrint(product: string): Answer | null {
  const numeric = product.replace(/\(([^()]+)\)(?:\^([2-5]))?/g, (_, body: string, exponent: string | undefined) => {
    const factors = body.replace(/([a-z])\^([2-4])/g, (_, letter: string, power: string) => letter.repeat(Number(power)))
      .replace(/([0-9a-z])(?=[a-z])/g, "$1×");
    return Array<string>(Number(exponent ?? 1)).fill(`(${factors})`).join("×");
  }).replace(/([0-9)])\(/g, "$1×(");
  const at = (letter = "") => valueOf(numeric.replace(/[a-z]/g, found => found === letter ? "2" : "1"));
  const scale = at();
  if (!scale || scale.top === BigInt(0)) return null;
  const powers: [string, number][] = [];
  for (const letter of [...new Set(numeric.match(/[a-z]/g))].sort()) {
    const found = at(letter);
    if (!found) return null;
    const top = found.top * scale.bottom, bottom = found.bottom * scale.top;
    if (top % bottom !== BigInt(0)) return null;
    const ratio = top / bottom;
    if (ratio <= BigInt(1) || (ratio & (ratio - BigInt(1))) !== BigInt(0)) return null;
    powers.push([letter, ratio.toString(2).length - 1]);
  }
  return answerKey({ top: Number(scale.top), bottom: Number(scale.bottom) }, powers);
}

const number = (n: number): Notation => ({ kind: "num", text: String(n) });
const minus: Notation = { kind: "sign", sign: "−" };
function face({ product }: Question) {
  const { outer, factors } = readProduct(product)!;
  const items = factors.map(({ top, bottom, powers, exponent }): Notation => {
    const body: Notation = bottom === 1 ? monomialNotation({ coefficient: top, powers }) : {
      kind: "row", items: [...(top < 0 ? [minus] : []), stackedFraction(Math.abs(top), bottom), monomialNotation({ coefficient: 1, powers })],
    };
    const base: Notation = { kind: "group", body };
    return exponent === 1 ? base : { kind: "power", base, exponent: number(exponent) };
  });
  if (outer !== 1) items.unshift(...(outer < 0 ? [minus] : []), number(Math.abs(outer)));
  return expressionFace(items.length === 1 ? items[0] : { kind: "row", items });
}

function identity({ product }: Question) {
  const { outer, factors } = readProduct(product)!;
  const ordered = factors.map(({ top, bottom, powers, exponent }) =>
    JSON.stringify([fraction(top, bottom), [...powers].sort(), exponent])).sort();
  return [outer, ordered];
}

export const monomialPower: Shape<Limits, Question> = {
  id: "alg.power-monomials",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "products");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.products) || !raw.products.length || raw.products.length > 256) {
      return { ok: false, problem: "products must list from 1 to 256 monomial power expressions" };
    }
    const products: string[] = [];
    const seen = new Set<string>();
    for (const product of raw.products as unknown[]) {
      if (typeof product !== "string" || !readProduct(product)) return { ok: false, problem: "products must include a monomial raised to a power" };
      const key = JSON.stringify(identity({ product }));
      if (seen.has(key)) return { ok: false, problem: "products must not repeat when their factors change order" };
      seen.add(key);
      products.push(product);
    }
    return { ok: true, limits: { products } };
  },
  ...smallSpace({
    list: ({ products }: Limits) => products.map(product => ({ product })),
    item: question => ({ question, answer: answer(question) }),
    width: question => answer(question).parts[0].value.length,
    difficulty({ product }) {
      const { outer, factors } = readProduct(product)!;
      const operation = factors.length > 1 ? 3 : factors.some(factor => factor.bottom > 1) ? 2 : outer !== 1 ? 1 : 0;
      const detail = factors.reduce((sum, factor) =>
        sum + factor.exponent + factor.powers.length + Number(factor.top < 0), Number(outer < 0));
      return 100 * operation + detail;
    },
  }),
  identity,
  answer,
  face,
  workedSteps(question) {
    const { outer, factors } = readProduct(question.product)!;
    const coefficients = factors.map(({ top, bottom, exponent }) => {
      const base = bottom > 1 ? `${top}/${bottom}` : String(top);
      return exponent === 1 ? base : `(${base})^${exponent}`;
    });
    if (outer !== 1) coefficients.unshift(String(outer));
    const coefficient = factors.reduce((total, factor) =>
      multiply(total, fraction(factor.top ** factor.exponent, factor.bottom ** factor.exponent)), fraction(outer, 1));
    const result = coefficient.bottom === 1 ? String(coefficient.top) : `${coefficient.top}/${coefficient.bottom}`;
    const letters = [...new Set(factors.flatMap(factor => factor.powers.map(([letter]) => letter)))].sort();
    const powers = letters.map(letter => {
      const terms = factors.flatMap(factor => {
        const entry = factor.powers.find(([name]) => name === letter);
        return entry ? [{ power: entry[1], repeat: factor.exponent }] : [];
      });
      const sum = terms.map(({ power, repeat }) => repeat === 1 ? String(power) : `${power} × ${repeat}`).join(" + ");
      return `${letter}: ${sum} = ${terms.reduce((value, term) => value + term.power * term.repeat, 0)}`;
    });
    const instruction = factors.length > 1 ? "Multiply, then add matching exponents." : "Multiply the exponents.";
    return [`Coefficients: ${coefficients.join(" × ")} = ${result}.`, `${instruction} ${powers.join(". ")}.`,
      answer(question).parts[0].value].map(text => ({ text, marks: [] }));
  },
  steps(question) {
    const value = answer(question).parts[0].value;
    return [{ text: `${question.product} = ${value}`, marks: [] }, { text: value, marks: [] }];
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const product = printed.replaceAll("−", "-").replaceAll("⁄", "/").replace(/\s+/g, "");
    if (!readProduct(product)) return null;
    const solved = answerFromPrint(product);
    return solved ? { question: { product }, answer: solved } : null;
  },
};
