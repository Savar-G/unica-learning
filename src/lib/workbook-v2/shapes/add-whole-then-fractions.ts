import { canonicalJson } from "../hash";
import { fractionAdd } from "./fraction-add";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const bounds = { bottom: { min: 2, max: 12 }, whole: { min: 1, max: 4 } };
interface Limits { bottom: Range; whole: Range }
type Question = Parameters<typeof fractionAdd.answer>[0];
type SourceLimits = Parameters<typeof fractionAdd.count>[0];

const base: SourceLimits = {
  ...bounds, common: { min: 2, max: 132 }, left: "whole", right: "mixed",
  relation: "any", regroup: "any", reduction: "any", pairs: "any",
};
const second: SourceLimits = { ...base, left: "fraction", right: "fraction", relation: "unlike" };

function everyPair() {
  const whole = fractionAdd.space?.(base);
  const proper = fractionAdd.space?.(second);
  if (!whole || !proper) throw new Error("The core addition shape has no indexed space");
  const count = Math.min(whole.count, proper.count);
  return Array.from({ length: count }, (_, index): [Question, Question] => [
    whole.at(Math.floor(index * whole.count / count), "").question,
    proper.at(Math.floor(index * proper.count / count), "").question,
  ]);
}

function table() {
  const pairs = everyPair();
  return { pairs, keys: new Set(pairs.flat().map(question => canonicalJson(question))) };
}
let paired: ReturnType<typeof table> | null = null;
const inBounds = (question: Question, limits: Limits) => question.operands.every(term =>
  (term.top === 0 || within(term.bottom, limits.bottom)) && (term.whole === 0 || within(term.whole, limits.whole)));
const copy = (question: Question): Question => ({ operands: [{ ...question.operands[0] }, { ...question.operands[1] }] });
function list(limits: Limits) {
  paired ??= table();
  return paired.pairs.filter(([whole, proper]) => inBounds(whole, limits) && inBounds(proper, limits)).flat().map(copy);
}

const answer = fractionAdd.answer;
const item = (question: Question) => ({ question, answer: answer(question) });

export const addWholeThenFractions: Shape<Limits, Question> = {
  id: "frac.add-whole-then-fractions",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list, item, difficulty: fractionAdd.difficulty,
    width: question => answer(question).parts[0].value.length * 100 + question.operands
      .reduce((size, { whole, top, bottom }) => size + (whole ? 2 : 0) + (top ? String(bottom).length + 1 : 0), 0),
  }),
  orderedRuns(limits, items) {
    if (!Number.isSafeInteger(items) || items < 1) return [];
    const questions = list(limits);
    const runs: Question[][] = [];
    for (let index = 0; index + items <= questions.length; index += 2) runs.push(questions.slice(index, index + items));
    return runs;
  },
  answer,
  solveAgain(rows) {
    const item = fractionAdd.solveAgain(rows);
    if (!item || !inBounds(item.question, bounds)) return null;
    paired ??= table();
    return paired.keys.has(canonicalJson(item.question)) ? item : null;
  },
  steps: fractionAdd.steps,
  face: fractionAdd.face,
};
