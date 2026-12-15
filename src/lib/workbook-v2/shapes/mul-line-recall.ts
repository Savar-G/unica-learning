// Mental recall of two- and three-digit products by one digit in the existing fact grid.
import { mulLine } from "./mul-line";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";

interface Limits { a: Range; b: Range; onesRowCarries: Range }
interface Question { a: number; b: number }
const bounds = { a: { min: 10, max: 999 }, b: { min: 2, max: 9 }, onesRowCarries: { min: 0, max: 2 } };
const nativeLimits = new WeakMap<Limits, Parameters<typeof mulLine.count>[0]>();

function asLine(limits: Limits) {
  const saved = nativeLimits.get(limits);
  if (saved) return saved;
  const full = { ...limits, product: { min: 20, max: 8991 },
    endsInZeroA: "allowed", endsInZeroB: "allowed", zeroInsideProduct: "allowed" } as const;
  nativeLimits.set(limits, full);
  return full;
}

const count = (limits: Limits) => mulLine.count(asLine(limits));

export const mulLineRecall: Shape<Limits, Question> = {
  id: "mul.line-recall",
  version: 2,
  answerKind: "whole-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), count),
  count,
  generate: (limits, seed) => mulLine.generate(asLine(limits), seed),
  space: limits => mulLine.space!(asLine(limits)),
  contains: (question, limits) => mulLine.contains!(question, asLine(limits)),
  difficulty: mulLine.difficulty,
  difficultyRange: limits => mulLine.difficultyRange(asLine(limits)),
  worstCase: limits => mulLine.worstCase(asLine(limits)),
  answer: mulLine.answer,
  solveAgain(rows) {
    if (rows.length !== 1 || !/^[1-9]\d{1,2} *× *[2-9] *=□$/.test(rows[0])) return null;
    return mulLine.solveAgain(rows);
  },
  steps: mulLine.steps,
  face: ({ a, b }) => ({ kind: "equation", tokens: [
    { text: String(a) }, { text: "×" }, { text: String(b) }, { text: "=" }, { blank: "answer" },
  ] }),
};
