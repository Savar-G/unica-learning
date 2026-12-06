import { canonicalJson } from "../hash";
import { fractionAdd } from "./fraction-add";
import { readLimitFields, readLimitsThat, within, type Range, type Shape, type ShapeSpace } from "./shape";
import { smallSpace } from "./small-space";

const bounds = { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 9 } };
const relationChoices = ["equal", "unlike", "any"] as const;
const reductionChoices = ["required", "none", "any"] as const;
const regroupChoices = ["mixed-only", "any"] as const;
const regroupPairs = [["below", "above"], ["above", "below"], ["exact", "exact"]] as const;
type Relation = Exclude<(typeof relationChoices)[number], "any">;
type Reduction = Exclude<(typeof reductionChoices)[number], "any">;
interface Limits {
  bottom: Range;
  whole: Range;
  relation: (typeof relationChoices)[number];
  reduction: (typeof reductionChoices)[number];
  regroup: (typeof regroupChoices)[number];
}
type Question = Parameters<typeof fractionAdd.answer>[0];
type SourceLimits = Parameters<typeof fractionAdd.count>[0];
type Pair = { questions: [Question, Question]; relation: Relation; reduction: Reduction; mixedCarries: boolean };

function source(limits: SourceLimits): ShapeSpace<Question> {
  const space = fractionAdd.space?.(limits);
  if (!space) throw new Error("The core addition shape has no indexed space");
  return space;
}

function pairsFor(relation: Relation, reduction: Reduction): Pair[] {
  const common: SourceLimits = {
    ...bounds, common: { min: 2, max: 380 }, relation, reduction, pairs: "any",
    left: "fraction", right: "fraction", regroup: "any",
  };
  return regroupPairs.flatMap(([properRegroup, mixedRegroup]) => {
    const proper = source({ ...common, regroup: properRegroup });
    const mixed = source({ ...common, left: "mixed", regroup: mixedRegroup });
    const count = Math.min(96, proper.count, mixed.count);
    return Array.from({ length: count }, (_, index): Pair => ({
      questions: [
        proper.at(Math.floor(index * proper.count / count), "").question,
        mixed.at(Math.floor(index * mixed.count / count), "").question,
      ],
      relation, reduction, mixedCarries: mixedRegroup === "above",
    }));
  });
}

function catalog() {
  const pairs = (["equal", "unlike"] as const).flatMap(relation =>
    (["required", "none"] as const).flatMap(reduction => pairsFor(relation, reduction)));
  return { pairs, keys: new Set(pairs.flatMap(pair => pair.questions.map(question => canonicalJson(question)))) };
}

let table: ReturnType<typeof catalog> | undefined;
const fits = ({ operands }: Question, limits: Limits) => operands.every(term =>
  within(term.bottom, limits.bottom) && (term.whole === 0 || within(term.whole, limits.whole)));
const copy = ({ operands: [a, b] }: Question): Question => ({ operands: [{ ...a }, { ...b }] });

function list(limits: Limits) {
  table ??= catalog();
  return table.pairs.filter(pair =>
    (limits.relation === "any" || pair.relation === limits.relation) &&
    (limits.reduction === "any" || pair.reduction === limits.reduction) &&
    (limits.regroup === "any" || pair.mixedCarries) &&
    pair.questions.every(question => fits(question, limits))).flatMap(pair => pair.questions.map(copy));
}

const answer = fractionAdd.answer;
const item = (question: Question) => ({ question, answer: answer(question) });
const termWidth = ({ whole, bottom }: Question["operands"][number]) =>
  (whole ? String(whole).length + 1 : 0) + String(bottom).length + 1;

export const addFractionsThenMixed: Shape<Limits, Question> = {
  id: "frac.add-fractions-then-mixed",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { relation: relationChoices, reduction: reductionChoices, regroup: regroupChoices }), limits => list(limits).length),
  ...smallSpace({
    list, item, difficulty: fractionAdd.difficulty,
    width: question => answer(question).parts[0].value.length * 100 + question.operands.reduce((size, term) => size + termWidth(term), 0),
  }),
  orderedRuns(limits, items) {
    if (!Number.isSafeInteger(items) || items < 1) return [];
    const questions = list(limits);
    const runs: Question[][] = [];
    for (let index = 0; index + items <= questions.length; index += 2) runs.push(questions.slice(index, index + items));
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
