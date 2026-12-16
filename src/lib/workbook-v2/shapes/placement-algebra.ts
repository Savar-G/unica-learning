// Numeric questions for individual Level 10 placement skills. Keys are derived
// from authored parameters and checked again from the printed question.
import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const size = { min: 2, max: 24 };

interface Problem {
  text: string;
  value: number;
}

interface Skill {
  make(n: number): Problem;
  read(text: string): number | null;
}

function matchNumbers(pattern: RegExp, text: string): number[] | null {
  return pattern.exec(text)?.slice(1).map(Number) ?? null;
}

const sizes = (range: Range) => Array.from({ length: range.max - range.min + 1 }, (_, i) => range.min + i);
const integers = (min: number, max: number) => sizes({ min, max });
const signed = (n: number) => n >= 0 ? `+${n}` : String(n);
const place = {
  "two-letter-factor": {
    make(n) {
      return { text: `x-ay divides x^2-${n === 2 ? "" : n - 1}xy-${n}y^2. Find a>0`, value: n };
    },
    read(text) {
      const terms = /^x-ay divides x\^2-([2-9]|[1-9]\d+)?xy-(\d+)y\^2\. Find a>0$/.exec(text);
      if (!terms) return null;
      const linear = -Number(terms[1] ?? 1);
      const constant = Number(terms[2]);
      // Substitute y=1 and the candidate x=a into the homogeneous quadratic.
      return integers(1, size.max).find(a => (a + linear) * a === constant) ?? null;
    },
  },
  "cube-factor-coefficient": {
    make(n) {
      const offset = n % 2 === 0 ? n : -n;
      return {
        text: `x^3${signed(offset ** 3)}=(x${signed(offset)})(x^2+bx+${n * n}). Find b`,
        value: -offset,
      };
    },
    read(text) {
      const terms = matchNumbers(/^x\^3([+-]\d+)=\(x([+-]\d+)\)\(x\^2\+bx\+(\d+)\)\. Find b$/, text);
      if (!terms) return null;
      const [cube, offset, square] = terms;
      // Multiply back by substituting x=1, and verify the constant and linear terms.
      const b = (1 + cube) / (1 + offset) - 1 - square;
      return offset * square === cube && b * offset + square === 0 ? b : null;
    },
  },
  discriminant: {
    make(n) {
      const delta = (n % 3 - 1) * n;
      return { text: `For x^2-${2 * n}x+${n * n - delta}=0, discriminant`, value: 4 * delta };
    },
    read(text) {
      const terms = matchNumbers(/^For x\^2-(\d+)x\+(\d+)=0, discriminant$/, text);
      if (!terms) return null;
      const [linear, constant] = terms;
      // Four times the offset in the completed square equals the discriminant.
      return 4 * ((linear / 2) ** 2 - constant);
    },
  },
  "sum-of-squared-roots": {
    make(n) {
      const sum = n + 1, product = n;
      return { text: `Sum of squared roots of x^2-${sum}x+${product}=0`, value: sum ** 2 - 2 * product };
    },
    read(text) {
      const terms = matchNumbers(/^Sum of squared roots of x\^2-(\d+)x\+(\d+)=0$/, text);
      if (!terms) return null;
      const [sum, product] = terms;
      const roots = integers(1, size.max).filter(x => x * (sum - x) === product);
      return roots.length === 2 ? roots.reduce((sum, x) => sum + x * x, 0) : null;
    },
  },
  "sum-of-squares-noninteger-roots": {
    make(n) {
      const sum = n + 1;
      const product = n === 2 ? 1 : 1 + n % 3;
      return { text: `Squares of roots: x^2-${sum}x+${product}=0`, value: sum ** 2 - 2 * product };
    },
    read(text) {
      const terms = matchNumbers(/^Squares of roots: x\^2-(\d+)x\+(\d+)=0$/, text);
      if (!terms) return null;
      const [sum, product] = terms;
      const discriminant = sum ** 2 - 4 * product;
      if (discriminant <= 0 || Number.isInteger(Math.sqrt(discriminant))) return null;
      // Square the two quadratic-formula roots and add. The cross terms cancel.
      return (sum ** 2 + discriminant) / 2;
    },
  },
  "system-positive-x": {
    make(n) {
      const y = n + 2;
      return { text: `y=x+2 and x^2+y^2=${n * n + y * y}. Positive x`, value: n };
    },
    read(text) {
      const terms = matchNumbers(/^y=x\+(\d+) and x\^2\+y\^2=(\d+)\. Positive x$/, text);
      if (!terms) return null;
      const [offset, sum] = terms;
      return integers(1, size.max).find(x => x ** 2 + (x + offset) ** 2 === sum) ?? null;
    },
  },
  "quotient-constant": {
    make(n) {
      return { text: `Quotient constant: (x^3+5x^2+${n}x+1)/(x+2)`, value: n - 6 };
    },
    read(text) {
      const terms = matchNumbers(/^Quotient constant: \(x\^3\+(\d+)x\^2\+(\d+)x\+(\d+)\)\/\(x\+(\d+)\)$/, text);
      if (!terms) return null;
      const [quadratic, linear, constant, divisor] = terms;
      const at = (x: number) => ((x + quadratic) * x + linear) * x + constant;
      const remainder = at(-divisor);
      return (at(0) - remainder) / divisor;
    },
  },
  "factor-zero": {
    make(n) {
      return { text: `x-a divides x^3-${n}x^2+x-${n}. Find a`, value: n };
    },
    read(text) {
      const terms = matchNumbers(/^x-a divides x\^3-(\d+)x\^2\+x-(\d+)\. Find a$/, text);
      if (!terms) return null;
      const [quadratic, constant] = terms;
      const roots = integers(-size.max, size.max).filter(x => ((x - quadratic) * x + 1) * x - constant === 0);
      return roots.length === 1 ? roots[0] : null;
    },
  },
  "identity-coefficient": {
    make(n) {
      return { text: `(x+${n})(x-3)=x^2+bx${signed(-3 * n)} for all x. Find b`, value: n - 3 };
    },
    read(text) {
      const terms = matchNumbers(/^\(x\+(\d+)\)\(x-(\d+)\)=x\^2\+bx(-\d+) for all x\. Find b$/, text);
      if (!terms) return null;
      const [a, b, constant] = terms;
      // At x=0 the two constants must match. At x=1 their difference gives b.
      return -a * b === constant ? (1 + a) * (1 - b) - 1 - constant : null;
    },
  },
  "mean-inequality-equality": {
    make(n) {
      return { text: `Where is x+${n * n}/x least for x>0? x`, value: n };
    },
    read(text) {
      const values = matchNumbers(/^Where is x\+(\d+)\/x least for x>0\? x$/, text);
      if (!values) return null;
      const [product] = values;
      // Equality in the mean inequality requires the two terms to agree.
      return integers(1, size.max).find(x => x === product / x) ?? null;
    },
  },
  "mean-inequality-minimum": {
    make(n) {
      return { text: `Least value of x+${n * n}/x for x>0`, value: 2 * n };
    },
    read(text) {
      const terms = matchNumbers(/^Least value of x\+(\d+)\/x for x>0$/, text);
      if (!terms) return null;
      const [product] = terms;
      // If y=x+product/x, then x^2-yx+product=0. The first attainable
      // nonnegative y here is the one for which that equation has a repeated root.
      return integers(1, 2 * size.max).find(y => y * y === 4 * product) ?? null;
    },
  },
} satisfies Record<string, Skill>;

type Mode = keyof typeof place;
interface Limits { mode: Mode; size: Range }
interface Question { mode: Mode; n: number }
const modes = Object.keys(place) as Mode[];
const key = (value: number): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value: String(value) }] });
const problem = ({ mode, n }: Question) => place[mode].make(n);
const answer = (question: Question) => key(problem(question).value);

const printed = new Map(modes.flatMap(mode =>
  sizes(size).map(n => [place[mode].make(n).text, { mode, n }] as const)));

export const placementAlgebra: Shape<Limits, Question> = {
  id: "placement.algebra",
  version: 1,
  answerKind: "signed-number",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { size }, { mode: modes }),
    limits => limits.size.max - limits.size.min + 1,
  ),
  ...smallSpace({
    list: (limits: Limits) => sizes(limits.size).map(n => ({ mode: limits.mode, n })),
    item: question => ({ question, answer: answer(question) }),
    difficulty: question => question.n,
    width: question => problem(question).text.length,
  }),
  face: question => expressionFace(problem(question).text),
  answer,
  steps: question => [{ text: String(problem(question).value), marks: [] }],
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text) return null;
    const question = printed.get(text);
    if (!question) return null;
    const value = place[question.mode].read(text);
    return value !== null && Number.isSafeInteger(value) ? { question, answer: key(value) } : null;
  },
};
