import type { Notation } from "../contract";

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

export function polynomialIdentityNotation(text: string): Notation | null {
  const identity = readIdentity(text);
  return identity && identityNotation(identity);
}
