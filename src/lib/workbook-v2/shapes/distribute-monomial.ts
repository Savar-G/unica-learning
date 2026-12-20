import type { Answer, Notation } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { monomialNotation, readMonomial, writtenMonomial, type Monomial, type Powers } from "./monomial";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Question { expression: string }
interface Limits { expressions: string[] }
interface Product { outside: Monomial; inside: Monomial[] }

function keyOf(powers: Powers): string {
  return writtenMonomial({ coefficient: 1, powers: [...powers].sort() });
}

function readTerm(text: string, constants: boolean): Monomial | null {
  if (constants && /^-?[1-9]$/.test(text)) return { coefficient: Number(text), powers: [] };
  const term = readMonomial(text);
  return term && Math.abs(term.coefficient) <= 9 && term.powers.every(([, power]) => power <= 4) ? term : null;
}

function readExpression(expression: string): Product[] | null {
  if (expression.length > 84 || expression.startsWith("+")) return null;
  const group = /([+-]?)([a-z0-9^]+)\(([^()]+)\)/gy;
  const result: Product[] = [];
  while (group.lastIndex < expression.length) {
    const match = group.exec(expression);
    if (!match || result.length === 2 || (result.length > 0 && !match[1])) return null;
    const [, sign, factor, body] = match;
    const outside = readTerm((sign === "-" ? "-" : "") + factor, false);
    const pieces = body.match(/[+-]?[^+-]+/g);
    if (!outside || !pieces || pieces.length < 2 || pieces.length > 3 || pieces.join("") !== body || body.startsWith("+")) return null;
    const inside: Monomial[] = [];
    for (const piece of pieces) {
      const term = readTerm(piece.replace(/^\+/, ""), true);
      if (!term || inside.some(prior => keyOf(prior.powers) === keyOf(term.powers))) return null;
      inside.push(term);
    }
    result.push({ outside, inside });
  }
  const letters = new Set(result.flatMap(({ outside, inside }) =>
    [outside, ...inside].flatMap(({ powers }) => powers.map(([letter]) => letter))));
  return result.length > 0 && letters.size <= 2 ? result : null;
}

const ordered = (powers: Powers): Powers => [...powers].sort();
const degree = (powers: Powers) => powers.reduce((total, [, power]) => total + power, 0);
function compare(a: Monomial, b: Monomial) {
  const byDegree = degree(b.powers) - degree(a.powers);
  if (byDegree !== 0) return byDegree;
  const powersA = new Map(a.powers), powersB = new Map(b.powers);
  const letters = [...new Set([...powersA.keys(), ...powersB.keys()])].sort();
  for (const letter of letters) {
    const difference = (powersB.get(letter) ?? 0) - (powersA.get(letter) ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function answerKey(terms: Monomial[]): Answer {
  const value = terms.filter(term => term.coefficient !== 0).sort(compare).map((term, i) =>
    (term.coefficient > 0 && i > 0 ? "+" : "") + writtenMonomial(term)).join("") || "0";
  return { parts: [{ name: "answer", kind: "simplified-expression", value }] };
}

function multipliedTerms(expression: string): Monomial[] {
  return readExpression(expression)!.flatMap(({ outside, inside }) => inside.map(term => {
    const powers = new Map(outside.powers);
    for (const [letter, power] of term.powers) powers.set(letter, (powers.get(letter) ?? 0) + power);
    return { coefficient: outside.coefficient * term.coefficient, powers: ordered([...powers]) };
  }));
}

function answer({ expression }: Question): Answer {
  const terms = new Map<string, Monomial>();
  for (const term of multipliedTerms(expression)) {
    const key = keyOf(term.powers);
    const coefficient = (terms.get(key)?.coefficient ?? 0) + term.coefficient;
    terms.set(key, { ...term, coefficient });
  }
  return answerKey([...terms.values()]);
}

function answerFromPrint(expression: string): Answer | null {
  const base = BigInt(1024), half = base / BigInt(2);
  const letters = [...new Set(expression.match(/[a-z]/g))].sort();
  const positions = new Map(letters.map((letter, i) => [letter, String(base ** BigInt(9 ** i))]));
  const explicit = expression.replace(/([a-z])\^([2-4])/g, (_, letter: string, power: string) => letter.repeat(Number(power)))
    .replace(/([\da-z)])(?=[a-z(])/g, "$1×").replace(/[a-z]/g, letter => positions.get(letter)!);
  const evaluated = valueOf(explicit);
  if (!evaluated || evaluated.bottom !== BigInt(1)) return null;
  const terms: Monomial[] = [];
  let rest = evaluated.top;
  for (let position = 0; rest !== BigInt(0); position++) {
    let coefficient = rest % base;
    if (coefficient >= half) coefficient -= base;
    if (coefficient < -half) coefficient += base;
    rest = (rest - coefficient) / base;
    if (coefficient === BigInt(0)) continue;
    const powers = letters.flatMap((letter, i) => {
      const power = Math.floor(position / (9 ** i)) % 9;
      return power > 0 ? [[letter, power] as const] : [];
    });
    terms.push({ coefficient: Number(coefficient), powers });
  }
  return answerKey(terms);
}

function printTerm(term: Monomial, i: number): Notation[] {
  const sign: Notation[] = term.coefficient < 0 ? [{ kind: "sign", sign: "−" }] : i > 0 ? [{ kind: "sign", sign: "+" }] : [];
  return [...sign, monomialNotation({ ...term, coefficient: Math.abs(term.coefficient) })];
}

function face({ expression }: Question) {
  const items = readExpression(expression)!.flatMap(({ outside, inside }, i): Notation[] => [
    ...printTerm(outside, i), { kind: "group", body: { kind: "row", items: inside.flatMap(printTerm) } },
  ]);
  return expressionFace({ kind: "row", items });
}

export const distributeMonomial: Shape<Limits, Question> = {
  id: "poly.distribute-monomial",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "expressions");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.expressions) || !raw.expressions.length || raw.expressions.length > 256) {
      return { ok: false, problem: "expressions must list from 1 to 256 monomial distributions" };
    }
    const expressions = new Set<string>();
    for (const expression of raw.expressions as unknown[]) {
      if (typeof expression !== "string" || !readExpression(expression) || expressions.has(expression)) {
        return { ok: false, problem: "expressions must be distinct and multiply one or two monomials by sums of unlike terms" };
      }
      expressions.add(expression);
    }
    return { ok: true, limits: { expressions: [...expressions] } };
  },
  ...smallSpace({
    list: ({ expressions }: Limits) => expressions.map(expression => ({ expression })),
    item: question => ({ question, answer: answer(question) }),
    difficulty({ expression }) {
      const products = readExpression(expression)!;
      const factors = products.flatMap(({ outside, inside }) => [outside, ...inside]);
      const letters = new Set(factors.flatMap(({ powers }) => powers.map(([letter]) => letter)));
      const signed = factors.filter(term => term.coefficient < 0).length;
      return 1000 * (products.length - 1) + 100 * (letters.size - 1) + 10 * signed + factors.length;
    },
    width: question => answer(question).parts[0].value.length,
  }),
  answer,
  face,
  workedSteps(question) {
    const expanded = multipliedTerms(question.expression).map((term, index) =>
      (index && term.coefficient > 0 ? "+" : "") + writtenMonomial(term)).join("");
    const value = answer(question).parts[0].value;
    const products = readExpression(question.expression)!;
    const terms = multipliedTerms(question.expression);
    const factor = (term: Monomial) => term.coefficient < 0 ? `(${writtenMonomial(term)})` : writtenMonomial(term);
    const operations = products.length === 1 && products[0].inside.length === 2
      ? products[0].inside.map((term, i) => `${factor(products[0].outside)} × ${factor(term)} = ${writtenMonomial(terms[i])}`)
      : [`Distribute: ${products.map(({ outside, inside }) => inside.map(term => `${factor(outside)} × ${factor(term)}`).join(" + ")).join(" + ")}`,
        `Multiply: ${expanded}`];
    operations.push(expanded !== value ? `Collect and simplify: ${value}` : `Write the sum: ${value}`);
    return [...operations, value].map(text => ({ text, marks: [] }));
  },
  steps(question) {
    const value = answer(question).parts[0].value;
    return [{ text: `${question.expression} = ${value}`, marks: [] }, { text: value, marks: [] }];
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const expression = printed.replaceAll("−", "-").replace(/\s+/g, "");
    if (!readExpression(expression)) return null;
    const key = answerFromPrint(expression);
    return key ? { question: { expression }, answer: key } : null;
  },
};
