import { canonicalJson } from "../hash";
import { fractionMultiply } from "./fraction-multiply";
import { readLimitFields, readLimitsThat, within, type Range, type Shape, type ShapeSpace } from "./shape";
import { smallSpace } from "./small-space";

const bounds = { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 12 } };
interface Limits { bottom: Range; whole: Range }
type Question = Parameters<typeof fractionMultiply.answer>[0];
type SourceLimits = Parameters<typeof fractionMultiply.count>[0];

const base: SourceLimits = {
  ...bounds, left: "fraction", right: "fraction", cancel: "some", wholeAnswer: "allowed",
};
const practice: SourceLimits[] = [
  base,
  { ...base, right: "mixed", whole: { min: 1, max: 6 } },
  { ...base, left: "mixed", right: "mixed", cancel: "both", whole: { min: 1, max: 6 } },
  { ...base, left: "mixed", right: "mixed", wholeAnswer: "only", whole: { min: 7, max: 12 } },
];

function productSpace(limits: SourceLimits): ShapeSpace<Question> {
  const space = fractionMultiply.space?.(limits);
  if (!space) throw new Error("The core multiplication shape has no indexed space");
  return space;
}

function catalog() {
  const spaces = practice.map(productSpace);
  // Each starting point offers a four-question set that leaves two mixed factors for last.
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

const answer = fractionMultiply.answer;
const item = (question: Question) => ({ question, answer: answer(question) });
const termWidth = ({ whole, top, bottom }: Question["left"]) =>
  (whole ? String(whole).length + 1 : 0) + (top ? String(bottom).length + 1 : 0);

export const fractionMixedProductsLast: Shape<Limits, Question> = {
  id: "frac.mul-mixed-products-last",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list, item, difficulty: fractionMultiply.difficulty,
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
  face: fractionMultiply.face,
  solveAgain(rows) {
    const item = fractionMultiply.solveAgain(rows);
    if (!item) return null;
    table ??= catalog();
    return table.keys.has(canonicalJson(item.question)) ? item : null;
  },
  steps: fractionMultiply.steps,
};
