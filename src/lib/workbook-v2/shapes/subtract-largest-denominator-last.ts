import { canonicalJson } from "../hash";
import { fractionSubtract } from "./fraction-subtract";
import { readLimitFields, readLimitsThat, within, type Range, type Shape, type ShapeSpace } from "./shape";
import { smallSpace } from "./small-space";

const bounds = { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 12 } };
interface Limits { bottom: Range; whole: Range }
type Question = Parameters<typeof fractionSubtract.answer>[0];
type SourceLimits = Parameters<typeof fractionSubtract.count>[0];

const base: SourceLimits = {
  ...bounds, bottom: { min: 2, max: 11 }, common: { min: 2, max: 380 },
  left: "mixed", right: "fraction", relation: "unlike", borrow: "never", reduces: "allowed",
  equalWholes: "allowed", zero: "never",
};
const practice: SourceLimits[] = [
  base,
  { ...base, left: "whole", right: "mixed", relation: "any", borrow: "only" },
  { ...base, relation: "multiple", borrow: "only" },
  { ...base, bottom: { min: 12, max: 20 }, right: "mixed", borrow: "only", reduces: "only" },
];

function subtractionSpace(limits: SourceLimits): ShapeSpace<Question> {
  const space = fractionSubtract.space?.(limits);
  if (!space) throw new Error("The core subtraction shape has no indexed space");
  return space;
}

function catalog() {
  const spaces = practice.map(subtractionSpace);
  // Each starting point offers a four-question set that leaves larger denominators for last.
  const count = Math.min(256, ...spaces.map(space => space.count));
  const groups = Array.from({ length: count }, (_, index) =>
    spaces.map(space => space.at(Math.floor(index * space.count / count), "").question));
  return { groups, keys: new Set(groups.flat().map(question => canonicalJson(question))) };
}

let table: ReturnType<typeof catalog> | undefined;
const fits = ({ left, right }: Question, limits: Limits) => [left, right].every(term =>
  (term.whole === 0 || within(term.whole, limits.whole)) && (term.top === 0 || within(term.bottom, limits.bottom)));
const copy = ({ left, right }: Question): Question => ({ left: { ...left }, right: { ...right } });
function list(limits: Limits) {
  table ??= catalog();
  return table.groups.filter(group => group.every(question => fits(question, limits))).flat().map(copy);
}

const answer = fractionSubtract.answer;
const item = (question: Question) => ({ question, answer: answer(question) });
const termWidth = ({ whole, top, bottom }: Question["left"]) =>
  (whole ? String(whole).length + 1 : 0) + (top ? String(bottom).length + 1 : 0);

export const subtractLargestDenominatorLast: Shape<Limits, Question> = {
  id: "frac.sub-largest-denominator-last",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list, item, difficulty: fractionSubtract.difficulty,
    width: question => answer(question).parts[0].value.length * 100 + termWidth(question.left) + termWidth(question.right),
  }),
  orderedRuns(limits, items) {
    if (!Number.isSafeInteger(items) || items < 1) return [];
    const questions = list(limits);
    const runs: Question[][] = [];
    for (let index = 0; index + items <= questions.length; index += practice.length) runs.push(questions.slice(index, index + items));
    return runs;
  },
  answer,
  face: fractionSubtract.face,
  solveAgain(rows) {
    const item = fractionSubtract.solveAgain(rows);
    if (!item) return null;
    table ??= catalog();
    return table.keys.has(canonicalJson(item.question)) ? item : null;
  },
  steps: fractionSubtract.steps,
};
