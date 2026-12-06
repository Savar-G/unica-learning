import { canonicalJson } from "../hash";
import { fractionAdd } from "./fraction-add";
import { readLimitFields, readLimitsThat, within, type Range, type Shape, type ShapeSpace } from "./shape";
import { smallSpace } from "./small-space";

const bounds = { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 9 } };
const profiles = ["proper-and-two-mixed", "mixed-and-whole", "any"] as const;
type Profile = Exclude<(typeof profiles)[number], "any">;
interface Limits { bottom: Range; whole: Range; profile: (typeof profiles)[number] }
type Question = Parameters<typeof fractionAdd.answer>[0];
type SourceLimits = Parameters<typeof fractionAdd.count>[0];
type Pair = { questions: [Question, Question]; profile: Profile };
type Addends = Pick<SourceLimits, "left" | "right" | "relation">;

const combos: Record<Profile, readonly [Addends, Addends]> = {
  "proper-and-two-mixed": [
    { left: "fraction", right: "fraction", relation: "unlike" },
    { left: "mixed", right: "mixed", relation: "unlike" },
  ],
  "mixed-and-whole": [
    { left: "mixed", right: "fraction", relation: "unlike" },
    { left: "whole", right: "mixed", relation: "any" },
  ],
};

function source(limits: SourceLimits): ShapeSpace<Question> {
  const space = fractionAdd.space?.(limits);
  if (!space) throw new Error("The core addition shape has no indexed space");
  return space;
}

function pairsFor(profile: Profile): Pair[] {
  const base = { ...bounds, common: { min: 2, max: 380 }, reduction: "any", pairs: "any", regroup: "any" } as const;
  const [first, second] = combos[profile].map(addends => source({ ...base, ...addends }));
  const count = Math.min(256, first.count, second.count);
  return Array.from({ length: count }, (_, index) => ({
    questions: [
      first.at(Math.floor(index * first.count / count), "").question,
      second.at(Math.floor(index * second.count / count), "").question,
    ],
    profile,
  }));
}

function catalog() {
  const pairs = [...pairsFor("proper-and-two-mixed"), ...pairsFor("mixed-and-whole")];
  return { pairs, keys: new Set(pairs.flatMap(pair => pair.questions.map(question => canonicalJson(question)))) };
}

let table: ReturnType<typeof catalog> | undefined;
const fits = ({ operands }: Question, limits: Limits) => operands.every(term =>
  (term.top === 0 || within(term.bottom, limits.bottom)) && (term.whole === 0 || within(term.whole, limits.whole)));
const copy = ({ operands: [a, b] }: Question): Question => ({ operands: [{ ...a }, { ...b }] });

function list(limits: Limits) {
  table ??= catalog();
  return table.pairs.filter(pair => (limits.profile === "any" || pair.profile === limits.profile) &&
    pair.questions.every(question => fits(question, limits))).flatMap(pair => pair.questions.map(copy));
}

const answer = fractionAdd.answer;
const item = (question: Question) => ({ question, answer: answer(question) });
const termWidth = ({ whole, top, bottom }: Question["operands"][number]) =>
  (whole ? String(whole).length + 1 : 0) + (top ? String(bottom).length + 1 : 0);

export const mixedAdditionPairs: Shape<Limits, Question> = {
  id: "frac.add-mixed-addition-pairs",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { profile: profiles }), limits => list(limits).length),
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
