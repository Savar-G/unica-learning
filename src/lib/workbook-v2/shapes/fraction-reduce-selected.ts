// Proper fractions with explicit sets of greatest common factors and allowed last digits.
import { pick } from "../hash";
import { fractionAnswer, fractionText, gcd } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { reduce, reduceOnce, type ReduceQuestion } from "./fraction-reduce";
import { isExactly, readLimitFields, readLimitsThat, wholeFields, within, type Range, type Shape } from "./shape";

const TOP = { min: 1, max: 398 };
const BOTTOM = { min: 2, max: 399 };
const FACTOR = { min: 1, max: 199 };
const DIGIT = { min: 0, max: 9 };
const UNIT = ["allowed", "only"] as const;

interface Limits {
  top: Range;
  bottom: Range;
  factors: number[];
  lastDigits: number[];
  unit: (typeof UNIT)[number];
}

const item = (question: ReduceQuestion) => ({ question, answer: reduce.answer(question) });
const pack = (top: number, bottom: number) => bottom * 400 + top;
const unpack = (value: number): ReduceQuestion => ({ top: value % 400, bottom: Math.floor(value / 400) });

function allowed(q: ReduceQuestion, limits: Limits) {
  if (!within(q.top, limits.top) || !within(q.bottom, limits.bottom) || q.top >= q.bottom) return false;
  const factor = gcd(q.top, q.bottom);
  return limits.factors.includes(factor) && limits.lastDigits.includes(q.top % 10) &&
    limits.lastDigits.includes(q.bottom % 10) && (limits.unit === "allowed" || q.top === factor);
}

function buildPool(limits: Limits) {
  const values: number[] = [];
  let easiest = Infinity, hardest = -Infinity;
  let widest = 0, largest = -1;
  for (let bottom = limits.bottom.min; bottom <= limits.bottom.max; bottom++) {
    if (!limits.lastDigits.includes(bottom % 10)) continue;
    for (const factor of limits.factors) {
      if (bottom % factor !== 0) continue;
      const first = Math.ceil(limits.top.min / factor) * factor;
      const last = Math.min(limits.top.max, bottom - 1, limits.unit === "only" ? factor : bottom - 1);
      for (let top = first; top <= last; top += factor) {
        if (!limits.lastDigits.includes(top % 10) || gcd(top, bottom) !== factor) continue;
        const value = pack(top, bottom);
        values.push(value);
        const score = factor * 1000 + bottom;
        easiest = Math.min(easiest, score);
        hardest = Math.max(hardest, score);
        const width = fractionText(top, bottom).length * 100 + fractionText(top / factor, bottom / factor).length;
        if (width > largest) { largest = width; widest = value; }
      }
    }
  }
  return { count: values.length, easiest, hardest, widest, at: (index: number) => item(unpack(values[index])) };
}

const pools = new WeakMap<Limits, ReturnType<typeof buildPool>>();
function pool(limits: Limits) {
  const existing = pools.get(limits);
  if (existing) return existing;
  const made = buildPool(limits);
  pools.set(limits, made);
  return made;
}

function selectedReduction(method: typeof reduce, id: string): Shape<Limits, ReduceQuestion> {
  return {
    id,
    version: 1,
    answerKind: "fraction",
    readLimits: raw => readLimitsThat<Limits>(
      readLimitFields(raw, { top: TOP, bottom: BOTTOM }, { unit: UNIT }, { factors: FACTOR, lastDigits: DIGIT }),
      limits => pool(limits).count,
    ),
    count: limits => pool(limits).count,
    space: pool,
    generate(limits, seed) {
      const space = pool(limits);
      return space.at(pick(seed, space.count));
    },
    contains(given, limits) {
      const question = wholeFields(given, ["top", "bottom"]);
      return question !== null && isExactly(given, question) && allowed(question, limits);
    },
    difficulty: method.difficulty,
    difficultyRange(limits) {
      const { easiest, hardest } = pool(limits);
      return { easiest, hardest };
    },
    worstCase: limits => item(unpack(pool(limits).widest)),
    answer: method.answer,
    face: method.face,
    steps(question) {
      const steps = method.steps(question);
      if (steps.length !== 1) return steps;
      const { text } = steps[0];
      return [{ text: `${text} = ${text}`, marks: [] }, steps[0]];
    },
    solveAgain(rows) {
      const expression = expressionOf(rows);
      const found = /^([1-9]\d{0,2})[/⁄]([1-9]\d{0,2})$/.exec(expression ?? "");
      if (!found) return null;
      const [top, bottom] = found.slice(1).map(Number);
      if (!within(bottom, BOTTOM) || top >= bottom) return null;
      const value = valueOf(found[0]), text = value && simplestOf(value);
      return text === null ? null : { question: { top, bottom }, answer: fractionAnswer("fraction", text) };
    },
  };
}

export const reduceSelected = selectedReduction(reduce, "frac.reduce-selected");
export const reduceSelectedOnce = selectedReduction(reduceOnce, "frac.reduce-selected-once");
