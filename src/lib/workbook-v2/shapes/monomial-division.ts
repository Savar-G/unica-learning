import type { Answer, Notation } from "../contract";
import { writtenRationalMonomial } from "../rational-monomial";
import { divide, expressionFace, fraction, type Fraction } from "./fraction";
import { expressionOf, valueOf, type Exact } from "./fraction-read";
import { monomialNotation, readMonomial, type Powers } from "./monomial";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Operand { coefficient: Fraction; powers: Powers }
interface Question { quotient: string }
interface Limits { quotients: string[] }

function readOperand(text: string): Operand | null {
  const whole = readMonomial(text);
  if (whole) return { coefficient: fraction(whole.coefficient, 1), powers: whole.powers };
  const match = /^\((-?[1-9]\d?)\/([1-9]\d?)\)([a-z].*)$/.exec(text);
  const letters = match && readMonomial(match[3]);
  if (!match || !letters) return null;
  const numerator = Number(match[1]), denominator = Number(match[2]);
  const reduced = fraction(numerator, denominator);
  return denominator > 1 && reduced.bottom === denominator ? { coefficient: reduced, powers: letters.powers } : null;
}

function readQuotient(quotient: string): [Operand, Operand] | null {
  if (quotient.length > 82 || !quotient.startsWith("(") || !quotient.endsWith(")")) return null;
  const [top, bottom, ...extra] = quotient.slice(1, -1).split(")/(");
  if (!top || !bottom || extra.length) return null;
  const numerator = readOperand(top), denominator = readOperand(bottom);
  if (!numerator || !denominator ||
      new Set([...numerator.powers, ...denominator.powers].map(([letter]) => letter)).size > 3) return null;
  return [numerator, denominator];
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function answerOf({ quotient }: Question): Answer {
  const [top, bottom] = readQuotient(quotient)!;
  const coefficient = divide(top.coefficient, bottom.coefficient);
  const exponents = new Map<string, number>(top.powers);
  for (const [letter, power] of bottom.powers) exponents.set(letter, (exponents.get(letter) ?? 0) - power);
  return key(writtenRationalMonomial(coefficient, [...exponents].sort()));
}

const numericFraction = ({ top, bottom }: Exact) => `(${top}/${bottom})`;
const exponentOfTwo = (n: bigint) => n > BigInt(0) && (n & (n - BigInt(1))) === BigInt(0)
  ? n.toString(2).length - 1 : null;

function answerFromPaper(quotient: string): Answer | null {
  const copied = quotient.replace(")/(", ")÷(").replace(/([a-z])\^([2-8])/g, (_, letter, exponent) =>
    letter.repeat(Number(exponent))).replace(/([0-9a-z)])(?=[a-z])/g, "$1×");
  const evaluate = (active = "") => valueOf(copied.replace(/[a-z]/g, letter => letter === active ? "2" : "1"));
  const coefficient = evaluate();
  if (!coefficient || coefficient.top === BigInt(0)) return null;
  const powers: [string, number][] = [];
  for (const letter of [...new Set(copied.match(/[a-z]/g))].sort()) {
    const doubled = evaluate(letter);
    const ratio = doubled && valueOf(numericFraction(doubled) + "÷" + numericFraction(coefficient));
    if (!ratio) return null;
    const above = exponentOfTwo(ratio.top), below = exponentOfTwo(ratio.bottom);
    if (above === null || below === null) return null;
    powers.push([letter, above - below]);
  }
  return key(writtenRationalMonomial({ top: Number(coefficient.top), bottom: Number(coefficient.bottom) }, powers));
}

const number = (n: number): Notation => ({ kind: "num", text: String(n) });
const row = (items: Notation[]): Notation => ({ kind: "row", items });
const group = (body: Notation): Notation => ({ kind: "group", body });
function termNotation({ coefficient: { top, bottom }, powers }: Operand): Notation {
  if (bottom === 1) return monomialNotation({ coefficient: top, powers });
  const scalar: Notation = { kind: "frac", form: "inline", num: number(Math.abs(top)), den: number(bottom) };
  const signed = top < 0 ? row([{ kind: "sign", sign: "−" }, scalar]) : scalar;
  return row([group(signed), monomialNotation({ coefficient: 1, powers })]);
}

export const monomialDivision: Shape<Limits, Question> = {
  id: "alg.divide-monomials",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "quotients");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.quotients) || raw.quotients.length === 0 || raw.quotients.length > 256) {
      return { ok: false, problem: "quotients must list from 1 to 256 monomial quotients" };
    }
    const quotients = new Set<string>();
    for (const quotient of raw.quotients as unknown[]) {
      if (typeof quotient !== "string" || quotients.has(quotient) || !readQuotient(quotient)) {
        return { ok: false, problem: "quotients must contain distinct pairs of monomials with nonzero coefficients" };
      }
      quotients.add(quotient);
    }
    return { ok: true, limits: { quotients: [...quotients] } };
  },
  ...smallSpace({
    list: ({ quotients }: Limits) => quotients.map(quotient => ({ quotient })),
    item: question => ({ question, answer: answerOf(question) }),
    width: question => answerOf(question).parts[0].value.length,
    difficulty({ quotient }) {
      const [a,b] = readQuotient(quotient)!;
      const coefficient = divide(a.coefficient,b.coefficient);
      const work = Number(a.coefficient.top !== 1 || b.coefficient.top !== 1) +
        2 * Number(coefficient.bottom !== 1) + 4 * Number(a.coefficient.bottom !== 1 || b.coefficient.bottom !== 1);
      return work * 100 + a.powers.length + b.powers.length;
    },
  }),
  answer: answerOf,
  face({ quotient }) {
    const [a, b] = readQuotient(quotient)!;
    return expressionFace({ kind: "frac", form: "inline", num: group(termNotation(a)), den: group(termNotation(b)) });
  },
  workedSteps(question) {
    const [top, bottom] = readQuotient(question.quotient)!;
    const display = ({ top, bottom }: Fraction) => bottom === 1 ? String(top) : `${top}/${bottom}`;
    const left = new Map(top.powers), right = new Map(bottom.powers);
    const exponents = [...new Set([...left.keys(), ...right.keys()])].sort().map(letter => {
      const a = left.get(letter) ?? 0, b = right.get(letter) ?? 0;
      return `${letter}: ${a} - ${b} = ${a - b}`;
    });
    const a = display(top.coefficient), b = display(bottom.coefficient);
    const result = display(divide(top.coefficient, bottom.coefficient));
    const factor = top.coefficient.bottom > 1 || bottom.coefficient.bottom > 1
      ? `(${a}) × (${display(fraction(bottom.coefficient.bottom, bottom.coefficient.top))})` : `${a} ÷ ${b}`;
    const denominator = [...right].some(([letter, exponent]) => exponent > (left.get(letter) ?? 0));
    return [
      `Divide coefficients: ${factor} = ${result}.`,
      `Subtract the exponents. ${exponents.join(". ")}.`,
      ...(denominator && /\D/.test(result) && Math.abs(top.coefficient.top) > 1
        ? ["Move each negative power to the denominator with a positive exponent."] : []),
      answerOf(question).parts[0].value,
    ].map(text => ({ text, marks: [] }));
  },
  steps(question) {
    const value = answerOf(question).parts[0].value;
    return [{ text: `${question.quotient} = ${value}`, marks: [] }, { text: value, marks: [] }];
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const quotient = printed.replace(/[−–]/g, "-").replaceAll("⁄", "/").replace(/\s+/g, "");
    if (!readQuotient(quotient)) return null;
    const answer = answerFromPaper(quotient);
    return answer ? { question: { quotient }, answer } : null;
  },
};
