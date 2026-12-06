import { canonicalJson } from "../hash";
import { fractionAdd } from "./fraction-add";
import { readLimitFields, readLimitsThat, within, type Range, type Shape, type ShapeSpace } from "./shape";
import { smallSpace } from "./small-space";

const bounds = { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 9 } };
interface Limits { bottom: Range; whole: Range }
type Question = Parameters<typeof fractionAdd.answer>[0];
type SourceLimits = Parameters<typeof fractionAdd.count>[0];

const base: SourceLimits = {
  ...bounds, common: { min: 2, max: 36 }, left: "fraction", right: "fraction",
  relation: "unlike", regroup: "below", reduction: "any", pairs: "any",
};
const carrying: SourceLimits = { ...base, regroup: "above" };
const mixed: SourceLimits = { ...carrying, left: "mixed", right: "mixed" };
const groupSize = 4;

function additionSpace(limits: SourceLimits): ShapeSpace<Question> {
  const space = fractionAdd.space?.(limits);
  if (!space) throw new Error("The core addition shape has no indexed space");
  return space;
}

function catalog() {
  const below = additionSpace(base);
  const above = additionSpace(carrying);
  const bothMixed = additionSpace(mixed);
  const count = Math.min(192, below.count, above.count, Math.floor(bothMixed.count / 2));
  const groups = Array.from({ length: count }, (_, index) => {
    const at = Math.floor(index * bothMixed.count / count);
    return [
      below.at(Math.floor(index * below.count / count), "").question,
      above.at(Math.floor(index * above.count / count), "").question,
      bothMixed.at(at, "").question,
      bothMixed.at(at + 1, "").question,
    ];
  });
  return { groups, keys: new Set(groups.flat().map(question => canonicalJson(question))) };
}

let table: ReturnType<typeof catalog> | undefined;
const fits = ({ operands }: Question, limits: Limits) => operands.every(term =>
  within(term.bottom, limits.bottom) && (term.whole === 0 || within(term.whole, limits.whole)));
const copy = ({ operands: [left, right] }: Question): Question => ({ operands: [{ ...left }, { ...right }] });

function list(limits: Limits) {
  table ??= catalog();
  return table.groups.filter(group => group.every(question => fits(question, limits))).flat().map(copy);
}

const answer = fractionAdd.answer;
const item = (question: Question) => ({ question, answer: answer(question) });
const termWidth = ({ whole, top, bottom }: Question["operands"][number]) =>
  (whole ? String(whole).length + 1 : 0) + (top ? String(bottom).length + 1 : 0);

export const addMostlyCarryingReview: Shape<Limits, Question> = {
  id: "frac.add-mostly-carrying-review",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list, item, difficulty: fractionAdd.difficulty,
    width: question => answer(question).parts[0].value.length * 100 + question.operands.reduce((sum, term) => sum + termWidth(term), 0),
  }),
  orderedRuns(limits, items) {
    if (!Number.isSafeInteger(items) || items < 1) return [];
    const questions = list(limits);
    const runs: Question[][] = [];
    for (let index = 0; index + items <= questions.length; index += groupSize) runs.push(questions.slice(index, index + items));
    return runs;
  },
  answer,
  face: fractionAdd.face,
  solveAgain(rows) {
    const item = fractionAdd.solveAgain(rows);
    if (!item) return null;
    table ??= catalog();
    return table.keys.has(canonicalJson(item.question)) ? item : null;
  },
  steps: fractionAdd.steps,
};
