import type { Answer } from "../contract";
import { notationText, type Notation } from "../notation";
import { fraction } from "./fraction";
import { valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const forms = ["power", "root", "any"] as const;
const solutions = ["whole", "fraction", "any"] as const;
interface Limits { form: (typeof forms)[number]; solution: (typeof solutions)[number]; rightExponent: Range }
interface Question { prime: number; basePower: number; rightPower: number; degree: number }

const formOf = (q: Question) => q.degree === 1 ? "power" : "root";
const solutionOf = (q: Question) => q.rightPower % (q.basePower * q.degree) === 0 ? "whole" : "fraction";
const primes = [2, 3];

const POOL: Question[] = [];
for (const prime of primes) {
  for (let basePower = 2; basePower <= 4; basePower++) {
    for (let rightPower = 2; rightPower <= 7 && prime ** rightPower <= 729; rightPower++) {
      POOL.push({ prime, basePower, rightPower, degree: 1 });
    }
    if (basePower === 4) continue;
    for (const degree of [2, 3]) {
      for (let rightPower = 1; rightPower <= 5; rightPower++) POOL.push({ prime, basePower, rightPower, degree });
    }
  }
}

function list({ form, solution, rightExponent }: Limits) {
  return POOL.filter(q => within(q.rightPower, rightExponent)
    && (form === "any" || formOf(q) === form)
    && (solution === "any" || solutionOf(q) === solution)).map(q => ({ ...q }));
}

const number = (value: number): Notation => ({ kind: "num", text: String(value) });
function equation({ prime, basePower, rightPower, degree }: Question): Notation {
  const right = number(prime ** rightPower);
  return { kind: "row", items: [
    { kind: "power", base: number(prime ** basePower), exponent: { kind: "var", name: "x" } },
    { kind: "sign", sign: "=" },
    degree === 1 ? right : { kind: "root", radicand: right, index: degree === 2 ? null : number(degree) },
  ] };
}

const key = (value: string): Answer => ({ parts: [{ name: "x", kind: "quadratic-solutions", value }] });
function answer({ rightPower, basePower, degree }: Question): Answer {
  const { top, bottom } = fraction(rightPower, basePower * degree);
  return key(bottom === 1 ? String(top) : `${top}/${bottom}`);
}

function readPower(value: number) {
  for (const prime of primes) {
    let remaining = value;
    let exponent = 0;
    while (remaining > 1 && remaining % prime === 0) {
      remaining /= prime;
      exponent++;
    }
    if (remaining === 1 && exponent > 0) return { prime, exponent };
  }
}

export const commonBaseEquation: Shape<Limits, Question> = {
  id: "eq.common-base", version: 1, answerKind: "quadratic-solutions",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { rightExponent: { min: 1, max: 7 } }, { form: forms, solution: solutions }),
    l => list(l).length,
  ),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: q => 10 * (q.degree - 1) + q.basePower + q.prime,
    width: q => 10 * notationText(equation(q)).length + answer(q).parts[0].value.length,
  }),
  answer,
  face: q => ({ kind: "equation", tokens: [{ notation: equation(q) }, { text: ":" }, { blank: "x" }] }),
  steps(q) {
    const { prime, basePower, rightPower, degree } = q;
    const exponent = degree === 1 ? String(rightPower) : `(${rightPower}/${degree})`;
    const right = degree === 1 ? String(rightPower) : `${rightPower}/${degree}`;
    return [
      `(${prime}^${basePower})^x = ${prime}^${exponent}`,
      `${prime}^(${basePower}x) = ${prime}^${exponent}`,
      `${basePower}x = ${right}`,
      answer(q).parts[0].value,
    ].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    if (rows.length !== 1) return null;
    const match = /^([1-9]\d{0,2})\^x = (?:([1-9]\d{0,2})|√\(([1-9]\d{0,2})\)|root\(3, ([1-9]\d{0,2})\)):□$/.exec(rows[0]);
    if (!match) return null;
    const [, left, power, square, cube] = match;
    const degree = power ? 1 : square ? 2 : 3;
    const radicand = Number(power ?? square ?? cube);
    const base = readPower(Number(left)), right = readPower(radicand);
    if (!base || !right || base.prime !== right.prime || base.exponent < 2 ||
        base.exponent > (degree === 1 ? 4 : 3) || radicand > 729 ||
        right.exponent < (degree === 1 ? 2 : 1) || right.exponent > (degree === 1 ? 7 : 5)) return null;
    const x = valueOf(`${right.exponent} ÷ (${base.exponent} × ${degree})`);
    if (!x) return null;
    return {
      question: { prime: base.prime, basePower: base.exponent, rightPower: right.exponent, degree },
      answer: key(x.bottom === BigInt(1) ? String(x.top) : `${x.top}/${x.bottom}`),
    };
  },
};
