import { canonicalJson } from "../hash";
import { fractionSubtract } from "./fraction-subtract";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const bounds = { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 7 } };
interface Limits { bottom: Range; whole: Range }
type Question = Parameters<typeof fractionSubtract.answer>[0];
type SourceLimits = Parameters<typeof fractionSubtract.count>[0];

const mixed: SourceLimits = {
  ...bounds, common: { min: 2, max: 380 }, left: "mixed", right: "mixed", relation: "unlike",
  borrow: "never", reduces: "allowed", equalWholes: "allowed", zero: "never",
};
const borrowing: SourceLimits = { ...mixed, borrow: "only" };

function table() {
  const mixedSpace = fractionSubtract.space?.(mixed);
  const borrowingSpace = fractionSubtract.space?.(borrowing);
  if (!mixedSpace || !borrowingSpace) throw new Error("The core subtraction shape has no indexed space");
  // Spread the exercises over both spaces while keeping ordered row selection small.
  const count = Math.min(256, mixedSpace.count, borrowingSpace.count);
  const pairs = Array.from({ length: count }, (_, at): [Question, Question] => [
    mixedSpace.at(Math.floor(at * mixedSpace.count / count), "").question,
    borrowingSpace.at(Math.floor(at * borrowingSpace.count / count), "").question,
  ]);
  return { pairs, keys: new Set(pairs.flat().map(question => canonicalJson(question))) };
}

let catalog: ReturnType<typeof table> | undefined;
const fits = ({ left, right }: Question, limits: Limits) => [left, right].every(term =>
  within(term.whole, limits.whole) && (term.top === 0 || within(term.bottom, limits.bottom)));
const copy = ({ left, right }: Question): Question => ({ left: { ...left }, right: { ...right } });

function list(limits: Limits) {
  catalog ??= table();
  return catalog.pairs.filter(([first, second]) => fits(first, limits) && fits(second, limits)).flat().map(copy);
}

const answer = fractionSubtract.answer;
const item = (question: Question) => ({ question, answer: answer(question) });
const termWidth = ({ whole, top, bottom }: Question["left"]) =>
  String(whole).length + 1 + (top ? String(bottom).length + 1 : 0);

export const subtractWithAndWithoutBorrowing: Shape<Limits, Question> = {
  id: "frac.sub-with-and-without-borrowing",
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
    for (let index = 0; index + items <= questions.length; index += 2) runs.push(questions.slice(index, index + items));
    return runs;
  },
  answer,
  solveAgain(rows) {
    const item = fractionSubtract.solveAgain(rows);
    if (!item) return null;
    catalog ??= table();
    return catalog.keys.has(canonicalJson(item.question)) ? item : null;
  },
  steps: fractionSubtract.steps,
  face: fractionSubtract.face,
};
