import { mulColumnTwoDigit } from "./mul-column-two-digit";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const bounds = {
  a: { min: 10, max: 99 }, b: { min: 10, max: 99 },
  onesRowCarries: { min: 0, max: 2 }, tensRowCarries: { min: 0, max: 2 }, addingRowsCarries: { min: 0, max: 3 },
};
const ORDERS = ["consecutive", "legal-increasing"] as const;
interface Limits extends Record<keyof typeof bounds, Range> { order: (typeof ORDERS)[number] }
interface Question { a: number; b: number }
type ColumnLimits = Parameters<typeof mulColumnTwoDigit.generate>[0];

function sourceLimits({ a, b, onesRowCarries, tensRowCarries, addingRowsCarries }: Limits): ColumnLimits {
  return {
    a, b, onesRowCarries, tensRowCarries, addingRowsCarries,
    product: { min: 100, max: 9801 },
    digit: { min: 1, max: 9 },
    topEndsInZero: "allowed", bottomEndsInZero: "allowed", middleDigitZero: "allowed",
  };
}

const known = new WeakMap<Limits, readonly Question[]>();
function list(limits: Limits): Question[] {
  let questions = known.get(limits);
  if (!questions) {
    const base = mulColumnTwoDigit.space(sourceLimits(limits));
    questions = Array.from({ length: base.count }, (_, i) => base.at(i).question);
    known.set(limits, questions);
  }
  return questions.map(question => ({ ...question }));
}

const answer = mulColumnTwoDigit.answer;
const item = (question: Question) => ({ question, answer: answer(question) });

export const mulColumnLadder: Shape<Limits, Question> = {
  id: "mul.column-ladder",
  version: 1,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { order: ORDERS }), limits => list(limits).length),
  ...smallSpace({
    list, item, difficulty: mulColumnTwoDigit.difficulty,
    width: ({ a, b }) => a * b,
  }),
  orderedRuns(limits, items) {
    if (!Number.isSafeInteger(items) || items < 1) return [];
    const legal = list(limits);
    const runs: Question[][] = [];
    let start = 0;
    for (let end = 0; end < legal.length; end++) {
      const current = legal[end];
      const prior = legal[end - 1];
      if (!prior || current.a !== prior.a || (limits.order === "consecutive" && current.b !== prior.b + 1)) start = end;
      if (end - start + 1 >= items) runs.push(legal.slice(end + 1 - items, end + 1));
    }
    return runs;
  },
  answer,
  solveAgain: rows => /^[1-9]\d$/.test(rows[0] ?? "") ? mulColumnTwoDigit.solveAgain(rows) : null,
  steps: mulColumnTwoDigit.steps,
  face: mulColumnTwoDigit.face,
};
