import { answerLine, type Answer, type AnswerPart, type EquationFace, type FaceToken } from "../contract";
import { fractionAdd, fractionAddCarryOrReduce } from "./fraction-add";
import { fractionText } from "./fraction";
import { isRecord, type Item, type Shape } from "./shape";

type AddQuestion = Parameters<typeof fractionAdd.answer>[0];
type AddLimits = Parameters<typeof fractionAdd.count>[0];
type Guide = "one" | "both";
type Result = "any" | "carry-or-reduce";
type Limits = Omit<AddLimits, "left" | "right" | "whole"> & { result: Result };
type Question = AddQuestion & { guide: Guide };

const sourceByLimits = new WeakMap<Limits, AddLimits>();
function addLimits(limits: Limits): AddLimits {
  const cached = sourceByLimits.get(limits);
  if (cached) return cached;
  const value: AddLimits = { ...limits, left: "fraction", right: "fraction", whole: { min: 1, max: 1 } };
  sourceByLimits.set(limits, value);
  return value;
}

const base = (result: Result) => result === "carry-or-reduce" ? fractionAddCarryOrReduce : fractionAdd;
const blank = (index: number) => `blank-${index + 1}`;
const numerator = (value: number, index: number): AnswerPart => ({ name: blank(index), kind: "whole-number", value: String(value) });
const sourceText = ({ top, bottom }: AddQuestion["operands"][number]) => fractionText(top, bottom);
const targetOf = ({ operands: [left, right] }: Question) => Math.max(left.bottom, right.bottom);

function guides(question: Question) {
  const target = targetOf(question);
  return question.operands.flatMap((operand, index) =>
    question.guide === "both" || operand.bottom !== target ? [{ index, value: operand.top * (target / operand.bottom) }] : []);
}

function answer(question: Question): Answer {
  const parts = guides(question).map(({ value }, i) => numerator(value, i));
  return { parts: [...parts, { ...fractionAdd.answer(question).parts[0], name: blank(parts.length) }] };
}

const item = (question: Question): Item<Question> => ({ question, answer: answer(question) });

function face(question: Question): EquationFace {
  const [left, right] = question.operands.map(sourceText);
  const byOperand = guides(question);
  const target = targetOf(question);
  const terms = [left, right].map((text, index): FaceToken[] => {
    const i = byOperand.findIndex(guide => guide.index === index);
    return i < 0 ? [{ text }] : [{ blank: blank(i) }, { text: `/${target}` }];
  });
  return { kind: "equation", tokens: [
    { text: left }, { text: "+" }, { text: right }, { text: "=" },
    ...terms[0], { text: "+" }, ...terms[1], { text: "=" }, { blank: blank(byOperand.length) },
  ] };
}

function solveAgain(rows: readonly string[], guide: Guide): Item<Question> | null {
  const singleLine = guide === "one" && rows.length === 1;
  const twoLines = rows.length === 2 && rows[0].endsWith("=");
  if (!singleLine && !twoLines) return null;
  const printed = /^([1-9]\d*\/[1-9]\d*\+[1-9]\d*\/[1-9]\d*)=([^=]+)=□$/.exec(rows.join(""));
  if (!printed) return null;
  const original = fractionAdd.solveAgain([`${printed[1]}=□`]);
  if (!original || original.question.operands.some(operand => operand.whole !== 0)) return null;
  const [a, b] = original.question.operands;
  const target = Math.max(a.bottom, b.bottom);
  if (a.bottom === b.bottom || target % Math.min(a.bottom, b.bottom) !== 0) return null;

  const terms = printed[2].split("+");
  if (terms.length !== 2) return null;
  const both = terms.every(term => term.startsWith("□"));
  if (both !== (guide === "both")) return null;
  const parts: AnswerPart[] = [];
  for (const [index, { top, bottom }] of original.question.operands.entries()) {
    if (!both && bottom === target) {
      if (terms[index] !== `${top}/${bottom}`) return null;
    } else {
      if (terms[index] !== `□/${target}`) return null;
      let converted = 0;
      for (let n = 0; n < target; n += bottom) converted += top;
      parts.push(numerator(converted, parts.length));
    }
  }
  parts.push({ ...original.answer.parts[0], name: blank(parts.length) });
  return { question: { ...original.question, guide }, answer: { parts } };
}

function guidedShape(id: string, guide: Guide): Shape<Limits, Question> {
  const widest = (limits: Limits) => ({ ...base(limits.result).worstCase(addLimits(limits)).question, guide });
  return {
    id, version: 1, answerKind: "fraction",
    readLimits(raw) {
      if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
      const { result, ...source } = raw;
      if (result !== "any" && result !== "carry-or-reduce") return { ok: false, problem: "result must be any or carry-or-reduce" };
      const fixed = ["left", "right", "whole"].find(name => Object.hasOwn(source, name));
      if (fixed) return { ok: false, problem: `unknown limit "${fixed}"` };
      if (source.relation !== "multiple" && source.relation !== "double") {
        return { ok: false, problem: "relation must be multiple or double" };
      }
      const read = base(result).readLimits({ ...source, left: "fraction", right: "fraction", whole: { min: 1, max: 1 } });
      return read.ok ? { ok: true, limits: { ...source, result } as Limits } : read;
    },
    count: limits => base(limits.result).count(addLimits(limits)),
    space(limits) {
      const space = base(limits.result).space!(addLimits(limits));
      return { count: space.count, seedIndependent: space.seedIndependent, at: (index, seed) => item({ ...space.at(index, seed).question, guide }) };
    },
    generate: (limits, seed) => item({ ...base(limits.result).generate(addLimits(limits), seed).question, guide }),
    contains(question, limits) {
      if (!isRecord(question) || question.guide !== guide) return false;
      const { operands, ...rest } = question;
      return Object.keys(rest).length === 1 && base(limits.result).contains!({ operands }, addLimits(limits));
    },
    identity: question => question.operands,
    difficulty: fractionAdd.difficulty,
    difficultyRange: limits => base(limits.result).difficultyRange(addLimits(limits)),
    worstCase: limits => item(widest(limits)),
    forms(limits) {
      const question = widest(limits);
      const [left, right] = question.operands;
      return guide === "one" ? [item(question), item({ ...question, operands: [right, left] })] : [item(question)];
    },
    answer,
    face,
    solveAgain: rows => solveAgain(rows, guide),
    steps(question) {
      const key = answer(question);
      const target = targetOf(question);
      const rewrites = guides(question).map(({ index, value }) => {
        const { top, bottom } = question.operands[index];
        return { text: `${top} × ${target / bottom} = ${value}`, marks: [] };
      });
      const steps = fractionAdd.steps(question).slice(0, -1);
      return [...rewrites, ...steps, { text: answerLine(key), marks: [] }];
    },
  };
}

export const fractionAddGuided = guidedShape("frac.add-guided", "one");
export const fractionAddBothGuided = guidedShape("frac.add-both-guided", "both");
