import { answerLine } from "../contract";
import { pick } from "../hash";
import { answerOf, faceOf, identity, partsOf, placesOf, readRemainder, remainderRange, type DivisionQuestion, type RemainderLimit } from "./division";
import { solveDivision } from "./division-rows";
import { isExactly, isRecord, readLimitFields, readLimitsThat, wholeFields, within, type Range, type Shape } from "./shape";

const bounds = { dividend: { min: 12, max: 999 }, divisor: { min: 2, max: 9 } };
const zeroLimits = ["never", "allowed", "only"] as const;
type ZeroLimit = (typeof zeroLimits)[number];

interface Limits {
  dividend: Range;
  divisor: Range;
  remainder: RemainderLimit;
  quotientDigits?: Range;
  leftOver?: Range;
  bringDownZero?: ZeroLimit;
  zeroInside?: ZeroLimit;
  zeroAtEnd?: ZeroLimit;
}

function readFields(raw: unknown) {
  if (!isRecord(raw)) return "the limits must be an object";
  return readLimitFields(raw, {
    ...bounds,
    ...(Object.hasOwn(raw, "quotientDigits") ? { quotientDigits: { min: 1, max: 3 } } : {}),
    ...(Object.hasOwn(raw, "leftOver") ? { leftOver: { min: 0, max: 2 } } : {}),
  }, {
    ...(Object.hasOwn(raw, "bringDownZero") ? { bringDownZero: zeroLimits } : {}),
    ...(Object.hasOwn(raw, "zeroInside") ? { zeroInside: zeroLimits } : {}),
    ...(Object.hasOwn(raw, "zeroAtEnd") ? { zeroAtEnd: zeroLimits } : {}),
  }, {}, { remainder: readRemainder });
}

function allowsZero(limit: ZeroLimit | undefined, hasZero: boolean): boolean {
  return limit === undefined || limit === "allowed" || limit === (hasZero ? "only" : "never");
}

function matchesPlaces(dividend: number, divisor: number, { quotientDigits, leftOver, bringDownZero, zeroInside, zeroAtEnd }: Limits): boolean {
  if (quotientDigits === undefined && leftOver === undefined && bringDownZero === undefined && zeroInside === undefined && zeroAtEnd === undefined) return true;
  const places = placesOf(dividend, divisor);
  const last = places.length - 1;
  return (quotientDigits === undefined || within(places.length, quotientDigits)) &&
    (leftOver === undefined || within(places.slice(0, last).filter(({ rest }) => rest > 0).length, leftOver)) &&
    allowsZero(bringDownZero, places.some(({ next }) => next === 0)) &&
    allowsZero(zeroInside, places.slice(1, last).some(({ times }) => times === 0)) &&
    allowsZero(zeroAtEnd, places[last].times === 0);
}

function question(dividend: number, divisor: number, parts: 1 | 2): DivisionQuestion {
  return { dividend, divisor, form: "bracket", parts };
}

const item = (q: DivisionQuestion) => ({ question: { ...q }, answer: answerOf(q) });
const difficulty = ({ dividend }: DivisionQuestion) => dividend;
function width({ dividend, divisor }: DivisionQuestion) {
  return 10 * String(dividend).length + String(Math.floor(dividend / divisor)).length;
}

function buildSpace(limits: Limits) {
  const remainder = remainderRange(limits.remainder), parts = partsOf(limits.remainder);
  const questions: DivisionQuestion[] = [];
  let widest: DivisionQuestion | undefined;
  let easiest = Infinity, hardest = -Infinity;
  for (let dividend = limits.dividend.min; dividend <= limits.dividend.max; dividend++) {
    for (let divisor = limits.divisor.min; divisor <= limits.divisor.max; divisor++) {
      if (!within(dividend % divisor, remainder) || !matchesPlaces(dividend, divisor, limits)) continue;
      const q = question(dividend, divisor, parts);
      questions.push(q);
      if (!widest || width(q) > width(widest)) widest = q;
      const score = difficulty(q);
      easiest = Math.min(easiest, score);
      hardest = Math.max(hardest, score);
    }
  }
  return { count: questions.length, seedIndependent: true as const, at: (index: number) => item(questions[index]), widest, easiest, hardest };
}

const spaces = new WeakMap<Limits, ReturnType<typeof buildSpace>>();
function space(limits: Limits) {
  const known = spaces.get(limits);
  if (known) return known;
  const made = buildSpace(limits);
  spaces.set(limits, made);
  return made;
}

export const divMentalBracket: Shape<Limits, DivisionQuestion> = {
  id: "div.mental-bracket",
  version: 2,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readFields(raw), limits => space(limits).count),
  count: limits => space(limits).count,
  space,
  generate(limits, seed) {
    const allowed = space(limits);
    return allowed.at(pick(seed, allowed.count));
  },
  contains(given, limits) {
    const numbers = wholeFields(given, ["dividend", "divisor"]);
    if (!numbers) return false;
    const { dividend, divisor } = numbers;
    return within(dividend, limits.dividend) && within(divisor, limits.divisor) &&
      within(dividend % divisor, remainderRange(limits.remainder)) &&
      matchesPlaces(dividend, divisor, limits) &&
      isExactly(given, question(dividend, divisor, partsOf(limits.remainder)));
  },
  difficulty,
  difficultyRange(limits) {
    const { easiest, hardest } = space(limits);
    return { easiest, hardest };
  },
  worstCase(limits) {
    const { widest } = space(limits);
    if (!widest) throw Error("No mental bracket division meets the limits");
    return item(widest);
  },
  answer: answerOf,
  solveAgain: rows => rows.length === 2
    ? solveDivision(rows, ({ dividend, divisor }) => within(dividend, bounds.dividend) && within(divisor, bounds.divisor))
    : null,
  face: q => faceOf(q, 0),
  identity,
  steps(q) {
    const { dividend, divisor, parts } = q;
    const quotient = Math.floor(dividend / divisor);
    const used = quotient * divisor;
    const lines = [`${quotient} × ${divisor} = ${used}`, `${used} ÷ ${divisor} = ${quotient}`];
    if (parts === 2) lines.push(`${dividend} - ${used} = ${dividend - used}`);
    return [...lines, answerLine(answerOf(q))].map(text => ({ text, marks: [] }));
  },
};
