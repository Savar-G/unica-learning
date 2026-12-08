import type { Notation } from "../contract";
import { expressionFace, fraction, fractionAnswer, simplestText } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const directions = ["forward", "reverse", "either"] as const;
interface Limits {
  start: Range;
  span: Range;
  divisor: Range;
  direction: typeof directions[number];
}
interface Question { lower: number; upper: number; divisor: number }

const starts = { min: 0, max: 6 };
const spans = { min: 1, max: 6 };
const divisors = { min: 1, max: 6 };
const values = ({ min, max }: Range) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const number = (n: number) => ({ kind: "num", text: String(n) } as const);

function list({ start, span, divisor, direction }: Limits): Question[] {
  return values(start).flatMap(low => values(span).flatMap(gap => values(divisor).flatMap(d => {
    const high = low + gap;
    const forward = { lower: low, upper: high, divisor: d };
    const reverse = { lower: high, upper: low, divisor: d };
    if (direction === "forward") return [forward];
    if (direction === "reverse") return [reverse];
    return [forward, reverse];
  })));
}

function notation({ lower, upper, divisor }: Question): Notation {
  const x = { kind: "var", name: "x" } as const;
  return {
    kind: "integral", lower: number(lower), upper: number(upper), variable: x,
    body: divisor === 1 ? x : { kind: "frac", form: "stacked", num: x, den: number(divisor) },
  };
}

function answer({ lower, upper, divisor }: Question) {
  const numerator = upper ** 2 - lower ** 2;
  const value = simplestText(fraction(Math.abs(numerator), 2 * divisor));
  return fractionAnswer("fraction", numerator < 0 ? "-" + value : value);
}

export const linearIntegral: Shape<Limits, Question> = {
  id: "integral.linear-definite",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { start: starts, span: spans, divisor: divisors }, { direction: directions }),
    limits => list(limits).length,
  ),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }),
    difficulty: ({ lower, upper, divisor }) => lower + upper + divisor + (lower > upper ? 12 : 0),
    width: question => answer(question).parts[0].value.length,
  }),
  face: question => expressionFace(notation(question)),
  answer,
  solveAgain(rows) {
    const expression = expressionOf(rows);
    const match = expression && /^∫\[(0|[1-9]\d?),(0|[1-9]\d?)\] x(?:⁄([2-6]))? dx$/.exec(expression);
    if (!match) return null;
    const lower = Number(match[1]), upper = Number(match[2]), divisor = Number(match[3] ?? 1);
    const span = Math.abs(upper - lower);
    if (Math.min(lower, upper) > starts.max || span < spans.min || span > spans.max) return null;
    // The signed trapezoid gives an independent check for a linear integrand.
    const area = valueOf(`${upper - lower} × (${upper} + ${lower}) ÷ ${2 * divisor}`);
    if (!area) return null;
    const negative = area.top < BigInt(0);
    const magnitude = simplestOf({ top: negative ? -area.top : area.top, bottom: area.bottom });
    if (magnitude === null) return null;
    return { question: { lower, upper, divisor }, answer: fractionAnswer("fraction", negative ? "-" + magnitude : magnitude) };
  },
  steps(question) {
    const { lower, upper, divisor } = question;
    const denominator = 2 * divisor;
    const value = answer(question).parts[0].value;
    const atLower = `${lower ** 2}/${denominator}`, atUpper = `${upper ** 2}/${denominator}`;
    const difference = upper > lower ? `${atUpper} - ${atLower}` : `-(${atLower} - ${atUpper})`;
    return [`${difference} = ${value}`, value]
      .map(text => ({ text, marks: [] }));
  },
};
