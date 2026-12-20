import type { Answer, Notation } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { isRecord, readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Term {
  coefficient: number;
  letter: string;
  degree: number;
}
interface Square {
  kind: "square";
  first: Term;
  second: Term;
  multiplier: number;
  addend: Term | null;
}
interface Product {
  kind: "conjugates" | "same-term";
  first: Term;
  second: Term;
  third: Term;
}
type Identity = Square | Product;

const magnitude = "[1-9][0-9]?";
const monomial = `(?:(?:${magnitude})?[a-z](?:\\^[23])?|${magnitude})`;
const binomial = `\\((-?${monomial})([+-]${monomial})\\)`;
const square = new RegExp(`^(-?${magnitude})?${binomial}\\^2$`);
const scaled = new RegExp(`^(-?${magnitude})\\(${binomial}\\^2([+-]${monomial})\\)$`);
const product = new RegExp(`^${binomial}${binomial}$`);

function readTerm(text: string): Term | null {
  const found = /^([+-]?)([1-9]\d?)?([a-z])?(?:\^([23]))?$/.exec(text);
  if (!found) return null;
  const [, sign, magnitude, letter = "", power] = found;
  const coefficient = Number(magnitude ?? 1);
  if (coefficient > 10 || (letter && magnitude === "1") || (!letter && (!magnitude || power))) return null;
  return { coefficient: (sign === "-" ? -1 : 1) * coefficient, letter, degree: letter ? Number(power ?? 1) : 0 };
}

const sameMonomial = (a: Term, b: Term) => a.letter === b.letter && a.degree === b.degree;
const sameTerm = (a: Term, b: Term) => sameMonomial(a, b) && a.coefficient === b.coefficient;

function readIdentity(text: string): Identity | null {
  if (text.length > 46) return null;
  const squared = square.exec(text) ?? scaled.exec(text);
  if (squared) {
    const [, outside, left, right, added] = squared;
    const first = readTerm(left), second = readTerm(right), addend = added ? readTerm(added) : null;
    const multiplier = Number(outside ?? 1);
    if (!first || !second || sameMonomial(first, second) || (!first.letter && !second.letter) ||
        (outside && (Math.abs(multiplier) < 2 || Math.abs(multiplier) > 9))) return null;
    if (added && (!addend?.letter || addend.degree !== 1 || addend.letter !== first.letter || second.letter)) return null;
    return { kind: "square", first, second, multiplier, addend };
  }
  const matched = product.exec(text);
  if (!matched) return null;
  const [, a, b, c, d] = matched;
  const first = readTerm(a), second = readTerm(b), repeated = readTerm(c), third = readTerm(d);
  if (!first || !second || !repeated || !third || !first.letter || !sameTerm(first, repeated) || sameMonomial(first, second)) return null;
  if (sameMonomial(second, third) && second.coefficient === -third.coefficient) {
    return { kind: "conjugates", first, second, third };
  }
  return first.degree === 1 && !second.letter && !third.letter && second.coefficient !== third.coefficient
    ? { kind: "same-term", first, second, third } : null;
}

const num = (n: number): Notation => ({ kind: "num", text: String(n) });
const signOf = (coefficient: number): Notation => ({ kind: "sign", sign: coefficient < 0 ? "−" : "+" });

function termNotation({ letter, degree, coefficient }: Term, first: boolean): Notation[] {
  const magnitude = Math.abs(coefficient);
  const variable: Notation = { kind: "var", name: letter };
  const printed = degree < 2 ? variable : { kind: "power" as const, base: variable, exponent: num(degree) };
  return [
    ...(!first || coefficient < 0 ? [signOf(coefficient)] : []),
    ...(magnitude !== 1 || !letter ? [num(magnitude)] : []),
    ...(letter ? [printed] : []),
  ];
}

const row = (items: Notation[]): Notation => ({ kind: "row", items });
const group = (items: Notation[]): Notation => ({ kind: "group", body: row(items) });
const bracket = (first: Term, second: Term) => group([...termNotation(first, true), ...termNotation(second, false)]);

function identityNotation(identity: Identity): Notation {
  const { first, second } = identity;
  const binomial = bracket(first, second);
  if (identity.kind !== "square") return row([binomial, bracket(first, identity.third)]);
  const power: Notation = { kind: "power", base: binomial, exponent: num(2) };
  const { multiplier, addend } = identity;
  if (multiplier === 1) return power;
  const scale = [...(multiplier < 0 ? [signOf(multiplier)] : []), num(Math.abs(multiplier))];
  return row([...scale, addend ? group([power, ...termNotation(addend, false)]) : power]);
}


interface Monomial { coefficient: number; letters: string }
interface Question { expression: string }
interface Limits { expressions: string[] }

const toMonomial = ({ coefficient, letter, degree }: Term): Monomial => ({ coefficient, letters: letter.repeat(degree) });
const times = (a: Term, b: Term, scalar = 1): Monomial => ({
  coefficient: a.coefficient * b.coefficient * scalar,
  letters: [...a.letter.repeat(a.degree) + b.letter.repeat(b.degree)].sort().join(""),
});

function identityTerms(identity: Identity): Monomial[] {
  const { first, second } = identity;
  if (identity.kind === "square") {
    const { multiplier, addend } = identity;
    return [
      times(first, first, multiplier), times(first, second, 2 * multiplier), times(second, second, multiplier),
      ...(addend ? [toMonomial({ ...addend, coefficient: multiplier * addend.coefficient })] : []),
    ];
  }
  if (identity.kind === "conjugates") return [times(first, first), times(second, second, -1)];
  const { third } = identity;
  return [times(first, first), times(first, { ...second, coefficient: second.coefficient + third.coefficient }), times(second, third)];
}

function written(terms: readonly Monomial[]): string {
  return terms.map(({ letters, coefficient }, index) => {
    const sign = coefficient < 0 ? "-" : index === 0 ? "" : "+";
    const variables = letters.replace(/([a-z])\1+/g, repeated => `${repeated[0]}^${repeated.length}`);
    const magnitude = Math.abs(coefficient);
    return sign + (variables && magnitude === 1 ? "" : String(magnitude)) + variables;
  }).join("") || "0";
}

function collected(terms: readonly Monomial[]): string {
  const coefficients = new Map<string, number>();
  for (const { coefficient, letters } of terms) coefficients.set(letters, (coefficients.get(letters) ?? 0) + coefficient);
  return written([...coefficients].filter(([, coefficient]) => coefficient !== 0)
    .map(([letters, coefficient]) => ({ letters, coefficient }))
    .sort((a, b) => b.letters.length - a.letters.length || (a.letters < b.letters ? -1 : a.letters > b.letters ? 1 : 0)));
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const answer = ({ expression }: Question) => key(collected(identityTerms(readIdentity(expression)!)));

function readAnswer(text: string): Answer | null {
  const letters = [...new Set(text.match(/[a-z]/g))].sort();
  const base = BigInt(4096);
  const places = new Map(letters.map((letter, index) => [letter, String(base ** BigInt(7 ** index))]));
  const numeric = text.replace(/\(([^()]+)\)\^2/g, "($1)×($1)").replace(/([a-z])\^([23])/g, (_, letter, power) => letter.repeat(Number(power)))
    .replace(/([0-9a-z)])(?=[a-z(])/g, "$1×").replace(/[a-z]/g, letter => places.get(letter)!);
  const result = valueOf(numeric);
  if (!result || result.bottom !== BigInt(1)) return null;
  const terms: Monomial[] = [];
  let n = result.top;
  for (let position = 0; n !== BigInt(0); position++) {
    const coefficient = (n % base + base + base / BigInt(2)) % base - base / BigInt(2);
    n = (n - coefficient) / base;
    if (coefficient === BigInt(0)) continue;
    terms.push({ coefficient: Number(coefficient), letters: letters.map((letter, index) =>
      letter.repeat(Math.floor(position / 7 ** index) % 7)).join("") });
  }
  return key(collected(terms));
}

function identitySteps({ expression }: Question) {
  const terms = identityTerms(readIdentity(expression)!);
  const expanded = written(terms.filter(({ coefficient }) => coefficient !== 0));
  const final = collected(terms);
  return [`${expression} = ${expanded}`, ...(expanded === final ? [] : [`${expanded} = ${final}`]), final]
    .map(text => ({ text, marks: [] }));
}

export const polynomialIdentity: Shape<Limits, Question> = {
  id: "poly.expand-identity",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "expressions");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.expressions) || raw.expressions.length < 1 || raw.expressions.length > 256) {
      return { ok: false, problem: "expressions must list from 1 to 256 binomial identities" };
    }
    const expressions = new Set<string>();
    for (const given of raw.expressions as unknown[]) {
      if (typeof given !== "string" || !readIdentity(given) || expressions.has(given)) {
        return { ok: false, problem: "expressions must be distinct binomial squares, conjugates or products with a shared term" };
      }
      expressions.add(given);
    }
    return { ok: true, limits: { expressions: [...expressions] } };
  },
  ...smallSpace({
    list: ({ expressions }: Limits) => expressions.map(expression => ({ expression })),
    item: question => ({ question, answer: answer(question) }),
    width: question => answer(question).parts[0].value.length,
    difficulty({ expression }) {
      const identity = readIdentity(expression)!;
      const extra = identity.kind === "square" ? Math.abs(identity.multiplier) - 1 + Number(Boolean(identity.addend)) * 10 : 12;
      return Math.abs(identity.first.coefficient) + Math.abs(identity.second.coefficient) +
        identity.first.degree + identity.second.degree + extra;
    },
  }),
  answer,
  face: ({ expression }) => expressionFace(identityNotation(readIdentity(expression)!)),
  steps: identitySteps,
  workedSteps(question) {
    const identity = readIdentity(question.expression)!;
    if (identity.kind !== "square") {
      const first = written([toMonomial(identity.first)]);
      const second = written([toMonomial(identity.second)]);
      const steps = identitySteps(question);
      const rule = identity.kind === "conjugates"
        ? `Use the difference of squares: (${first})^2 - (${second})^2.`
        : `Distribute first: ${written([times(identity.first, identity.first), times(identity.first, identity.third),
          times(identity.second, identity.first), times(identity.second, identity.third)])}.`;
      return [{ text: rule, marks: [] }, ...steps];
    }
    if (identity.multiplier !== 1 || identity.addend) {
      const [first, middle, last] = identityTerms({ ...identity, multiplier: 1, addend: null });
      return [{ text: `Square before scaling: ${written([first, middle, last])}.`, marks: [] }, ...identitySteps(question)];
    }
    const first = written([toMonomial(identity.first)]);
    const second = written([toMonomial(identity.second)]);
    const terms = identityTerms(identity);
    return [
      `Square both terms: (${first})^2 = ${written([terms[0]])} and (${second})^2 = ${written([terms[2]])}.`,
      `Add twice their product: 2 × (${first}) × (${second}) = ${written([terms[1]])}.`,
      collected(terms),
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const expression = printed.replaceAll("−", "-").replace(/\s+/g, "");
    if (!readIdentity(expression)) return null;
    const answer = readAnswer(expression);
    return answer ? { question: { expression }, answer } : null;
  },
};

interface SpecialLimits { n: Range }
interface SpecialQuestion { n: number }

const specialBounds = { min: 2, max: 18 };
const specialList = ({ n }: SpecialLimits) => Array.from({ length: n.max - n.min + 1 }, (_, i) => ({ n: n.min + i }));
const specialText = (n: number) => n % 2 ? `(x+${n})^2` : `(x+${n})(x-${n})`;
function specialIdentity(n: number): Identity {
  const first = { coefficient: 1, letter: "x", degree: 1 };
  const second = { coefficient: n, letter: "", degree: 0 };
  return n % 2
    ? { kind: "square", first, second, multiplier: 1, addend: null }
    : { kind: "conjugates", first, second, third: { ...second, coefficient: -n } };
}
const specialAnswer = ({ n }: SpecialQuestion) => key(collected(identityTerms(specialIdentity(n))));

export const specialProduct: Shape<SpecialLimits, SpecialQuestion> = {
  id: "poly.special-product", version: 1, answerKind: "simplified-expression",
  readLimits: raw => readLimitsThat<SpecialLimits>(readLimitFields(raw, { n: specialBounds }, {}), l => specialList(l).length),
  ...smallSpace({
    list: specialList,
    item: question => ({ question, answer: specialAnswer(question) }),
    difficulty: q => q.n,
    width: q => specialAnswer(q).parts[0].value.length,
  }),
  answer: specialAnswer,
  face: ({ n }) => expressionFace(identityNotation(specialIdentity(n))),
  steps({ n }) {
    const value = specialAnswer({ n }).parts[0].value;
    const pattern = n % 2 ? `x^2+2 × x × ${n}+${n} × ${n}` : `x^2-${n} × ${n}`;
    return [`${specialText(n)} = ${pattern}`, `${pattern} = ${value}`, value].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const ink = expressionOf(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const text = ink.replaceAll("−", "-").replace(/\s+/g, "");
    const match = /^\(x\+([2-9]|1[0-8])\)/.exec(text);
    if (!match) return null;
    const n = Number(match[1]);
    if (text !== specialText(n)) return null;
    const answer = readAnswer(text);
    return answer ? { question: { n }, answer } : null;
  },
};
