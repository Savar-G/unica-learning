import { answerLine } from "../contract";
import { pick } from "../hash";
import { answerOf, divisionSteps, faceOf, identity, workLinesOf, type DivisionQuestion } from "./division";
import { solveDivision } from "./division-rows";
import { isExactly, isRecord, readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";

const ranges = {
  dividend: { min: 10, max: 999 },
  divisor: { min: 10, max: 99 },
  quotient: { min: 1, max: 99 },
};
const words = {
  remainder: ["none", "any", "some"],
  remainderSize: ["any", "small", "near-divisor"],
  quotientZero: ["any", "contains-zero", "ends-in-zero"],
  estimate: ["any", "exact", "one-high", "one-low", "needs-correction"],
} as const;
const sets = { divisorOnes: { min: 0, max: 9 } };
type Limits = Record<keyof typeof ranges, Range> & {
  [K in keyof typeof words]: (typeof words)[K][number];
} & { divisorOnes: readonly number[] };

function remainderRange(divisor: number, limits: Limits): Range {
  return {
    min: Math.max(limits.remainder === "some" ? 1 : 0, limits.remainderSize === "near-divisor" ? divisor - 4 : 0),
    max: limits.remainder === "none" ? 0 : limits.remainderSize === "small" ? Math.min(4, divisor - 1) : divisor - 1,
  };
}

function estimateAllows(dividend: number, divisor: number, quotient: number, mode: Limits["estimate"]): boolean {
  if (mode === "any") return true;
  // The estimate is for a single quotient digit. Use the divisor itself when its ones digit is 5.
  if (quotient > 9) return false;
  const base = divisor % 10 === 5 ? divisor : Math.round(divisor / 10) * 10;
  const guess = Math.min(9, Math.floor(dividend / base));
  switch (mode) {
    case "exact": return guess === quotient;
    case "one-high": return guess === quotient + 1;
    case "one-low": return guess === quotient - 1;
    case "needs-correction": return guess !== quotient;
  }
}

function zeroAllows(quotient: number, mode: Limits["quotientZero"]): boolean {
  if (mode === "any") return true;
  return mode === "ends-in-zero" ? quotient % 10 === 0 : String(quotient).includes("0");
}

interface Run { divisor: number; first: number; width: number; count: number }

function runsOf(limits: Limits): Run[] {
  const runs: Run[] = [];
  for (let divisor = limits.divisor.min; divisor <= limits.divisor.max; divisor++) {
    if (!limits.divisorOnes.includes(divisor % 10)) continue;
    const { min, max } = remainderRange(divisor, limits);
    if (min > max) continue;
    const first = Math.max(limits.quotient.min, Math.ceil((limits.dividend.min - max) / divisor));
    const last = Math.min(limits.quotient.max, Math.floor((limits.dividend.max - min) / divisor));
    if (first > last) continue;
    if (limits.estimate === "any" && limits.quotientZero === "any") {
      // Only the first and last quotients can be clipped by the dividend range.
      const low = Math.max(limits.dividend.min, first * divisor + min);
      const high = Math.min(limits.dividend.max, first * divisor + max);
      runs.push({ divisor, first: low, width: high - low + 1, count: high - low + 1 });
      if (last > first + 1) runs.push({ divisor, first: (first + 1) * divisor + min, width: max - min + 1, count: (last - first - 1) * (max - min + 1) });
      if (last > first) {
        const tail = last * divisor + min;
        const width = Math.min(limits.dividend.max, last * divisor + max) - tail + 1;
        runs.push({ divisor, first: tail, width, count: width });
      }
      continue;
    }
    const end = limits.estimate === "any" ? last : Math.min(last, 9);
    for (let quotient = first; quotient <= end; quotient++) {
      if (!zeroAllows(quotient, limits.quotientZero)) continue;
      const low = Math.max(limits.dividend.min, quotient * divisor + min);
      const high = Math.min(limits.dividend.max, quotient * divisor + max);
      if (limits.estimate === "any") {
        runs.push({ divisor, first: low, width: high - low + 1, count: high - low + 1 });
        continue;
      }
      for (let dividend = low; dividend <= high; dividend++) {
        if (estimateAllows(dividend, divisor, quotient, limits.estimate)) runs.push({ divisor, first: dividend, width: 1, count: 1 });
      }
    }
  }
  return runs;
}

const size = (runs: readonly Run[]) => runs.reduce((count, run) => count + run.count, 0);
const dividendAt = ({ first, divisor, width }: Run, i: number) => first + Math.floor(i / width) * divisor + i % width;
const partsOf = (limits: Limits) => limits.remainder === "none" ? 1 : 2;
const item = (dividend: number, divisor: number, limits: Limits) => {
  const question: DivisionQuestion = { dividend, divisor, form: "bracket", parts: partsOf(limits) };
  return { question, answer: answerOf(question) };
};
const digits = (n: number) => String(n).length;
function widthOf(dividend: number, divisor: number, limits: Limits): number {
  const quotient = digits(Math.floor(dividend / divisor));
  const answer = partsOf(limits) === 1 ? quotient : Math.max(quotient, digits(dividend % divisor));
  return 100 * digits(dividend) + 10 * quotient + answer;
}

function space(limits: Limits) {
  const runs = runsOf(limits);
  return {
    count: size(runs),
    at(index: number) {
      if (!Number.isSafeInteger(index) || index < 0) throw new RangeError("division item index is outside the pool");
      for (const run of runs) {
        if (index < run.count) return item(dividendAt(run, index), run.divisor, limits);
        index -= run.count;
      }
      throw new RangeError("division item index is outside the pool");
    },
  };
}

export const divTwoDigit: Shape<Limits, DivisionQuestion> = {
  id: "div.two-digit-bracket",
  version: 1,
  answerKind: "whole-number",
  readLimits: (raw) => readLimitsThat<Limits>(readLimitFields(raw, ranges, words, sets), (limits) => size(runsOf(limits))),
  generate(limits, seed) {
    const pool = space(limits);
    return pool.at(pick(seed, pool.count));
  },
  count: (limits) => size(runsOf(limits)),
  space,
  contains(question, limits) {
    if (!isRecord(question)) return false;
    const { dividend, divisor } = question;
    if (typeof dividend !== "number" || typeof divisor !== "number" || !Number.isSafeInteger(dividend) || !Number.isSafeInteger(divisor)) return false;
    if (!within(dividend, limits.dividend) || !within(divisor, limits.divisor) || !limits.divisorOnes.includes(divisor % 10)) return false;
    const quotient = Math.floor(dividend / divisor);
    return within(quotient, limits.quotient)
      && within(dividend % divisor, remainderRange(divisor, limits))
      && zeroAllows(quotient, limits.quotientZero)
      && estimateAllows(dividend, divisor, quotient, limits.estimate)
      && isExactly(question, item(dividend, divisor, limits).question);
  },
  difficulty: ({ dividend }) => dividend,
  difficultyRange(limits) {
    let easiest = Infinity;
    let hardest = -Infinity;
    for (const run of runsOf(limits)) {
      easiest = Math.min(easiest, run.first);
      hardest = Math.max(hardest, dividendAt(run, run.count - 1));
    }
    return { easiest, hardest };
  },
  worstCase(limits) {
    let widest = item(10, 10, limits);
    let width = 0;
    for (const run of runsOf(limits)) {
      const dividend = dividendAt(run, run.count - 1);
      const current = widthOf(dividend, run.divisor, limits);
      if (current <= width) continue;
      widest = item(dividend, run.divisor, limits);
      width = current;
    }
    return widest;
  },
  answer: answerOf,
  solveAgain: (rows) => rows.length === 2
    ? solveDivision(rows, ({ dividend, divisor, quotient }) => within(dividend, ranges.dividend) && within(divisor, ranges.divisor) && within(quotient, ranges.quotient))
    : null,
  steps: (question) => divisionSteps(question, answerLine(answerOf(question))),
  face: (question) => faceOf(question, workLinesOf(question)),
  identity,
};
