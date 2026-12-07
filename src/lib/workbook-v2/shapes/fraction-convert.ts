// Changing the form of a fraction: an improper fraction to a mixed or a whole number (11/4 = 2 3/4, 12/4 = 3), and a
// mixed number to an improper fraction (2 3/4 = 11/4). `bottom` is the bottom number and `whole` the whole number.
import type { Step } from "../contract";
import { expressionFace, fractionAnswer, fractionText, gcd, mixedText, simplestText, stackedFraction, stackedMixedNumber } from "./fraction";
import { expressionOf, improperOf, simplestOf, valueOf } from "./fraction-read";
import { isRecord, readLimitFields, readLimitsThat, within, type Item, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const BOTTOM: Range = { min: 2, max: 20 };
const WHOLE: Range = { min: 1, max: 12 };
const ONLY = ["never", "allowed", "only"] as const;
type Only = (typeof ONLY)[number];
const allows = (limit: Only, is: boolean) => limit === "allowed" || (limit === "only") === is;
const line = (text: string): Step => ({ text, marks: [] });

export interface ToMixedLimits { bottom: Range; whole: Range; wholeAnswer: Only; reduces: Only; unitFractionResult?: Only }
/** An improper fraction as printed: its top is the bottom or more. */
export interface ToMixedQuestion { top: number; bottom: number }

const toMixedAnswer = ({ top, bottom }: ToMixedQuestion) => fractionAnswer("fraction", simplestText({ top, bottom }));
/** Whether the fraction that is left over is not in lowest terms. */
const leftReduces = ({ top, bottom }: ToMixedQuestion) => top % bottom !== 0 && gcd(top % bottom, bottom) > 1;

function toMixedList({ bottom, whole, wholeAnswer, reduces, unitFractionResult = "allowed" }: ToMixedLimits): ToMixedQuestion[] {
  const out: ToMixedQuestion[] = [];
  for (let d = bottom.min; d <= bottom.max; d++) {
    for (let w = whole.min; w <= whole.max; w++) {
      for (let rest = 0; rest < d; rest++) {
        const q = { top: w * d + rest, bottom: d };
        if (allows(wholeAnswer, rest === 0) && allows(reduces, leftReduces(q))
          && allows(unitFractionResult, rest > 0 && d % rest === 0)) out.push(q);
      }
    }
  }
  return out;
}

export const toMixed: Shape<ToMixedLimits, ToMixedQuestion> = {
  id: "frac.to-mixed",
  version: 2,
  answerKind: "fraction",
  readLimits(raw) {
    const words = { wholeAnswer: ONLY, reduces: ONLY };
    const fields = readLimitFields(raw, { bottom: BOTTOM, whole: WHOLE }, isRecord(raw) && Object.hasOwn(raw, "unitFractionResult")
      ? { ...words, unitFractionResult: ONLY }
      : words);
    return readLimitsThat<ToMixedLimits>(fields, (limits) => toMixedList(limits).length);
  },
  ...smallSpace({
    list: toMixedList,
    item: (question): Item<ToMixedQuestion> => ({ question, answer: toMixedAnswer(question) }),
    // A whole answer is the easiest, then one with a fraction left, then one whose fraction must be reduced; then a larger bottom and whole number.
    difficulty: (q) => (q.top % q.bottom === 0 ? 0 : leftReduces(q) ? 2 : 1) * 10_000 + q.bottom * 100 + Math.floor(q.top / q.bottom),
    width: (q) => Math.max(fractionText(q.top, q.bottom).length, simplestText(q).length),
  }),
  answer: toMixedAnswer,
  /** Reads the printed fraction and works out its value with its own arithmetic. */
  solveAgain(rows) {
    const found = /^([1-9]\d*)[\/⁄]([1-9]\d*)$/.exec(expressionOf(rows) ?? "");
    const [top, bottom] = found ? [Number(found[1]), Number(found[2])] : [0, 0];
    if (!found || !within(bottom, BOTTOM) || top < bottom || !within(Math.floor(top / bottom), WHOLE)) return null;
    const value = valueOf(found[0]), text = value && simplestOf(value);
    return text ? { question: { top, bottom }, answer: fractionAnswer("fraction", text) } : null;
  },
  steps({ top, bottom }) {
    const [whole, rest] = [Math.floor(top / bottom), top % bottom];
    const printed = fractionText(top, bottom);
    if (rest === 0) return [line(`${printed} = ${top} ÷ ${bottom}`), line(`${top} ÷ ${bottom} = ${whole}`), line(String(whole))];
    const parts = `${fractionText(whole * bottom, bottom)} + ${fractionText(rest, bottom)}`;
    const mixed = mixedText(whole, rest, bottom), answer = simplestText({ top, bottom });
    return [line(`${printed} = ${parts}`), line(`${parts} = ${mixed}`), ...(mixed === answer ? [] : [line(`${mixed} = ${answer}`)]), line(answer)];
  },
  face: ({ top, bottom }) => expressionFace(stackedFraction(top, bottom)),
};

export interface ToImproperLimits { bottom: Range; whole: Range }
/** A mixed number as printed: its fraction is proper and in lowest terms. */
export interface ToImproperQuestion { whole: number; top: number; bottom: number }

const toImproperAnswer = ({ whole, top, bottom }: ToImproperQuestion) => fractionAnswer("improper-fraction", fractionText(whole * bottom + top, bottom));

function toImproperList({ bottom, whole }: ToImproperLimits): ToImproperQuestion[] {
  const out: ToImproperQuestion[] = [];
  for (let d = bottom.min; d <= bottom.max; d++) {
    for (let w = whole.min; w <= whole.max; w++) for (let top = 1; top < d; top++) if (gcd(top, d) === 1) out.push({ whole: w, top, bottom: d });
  }
  return out;
}

export const toImproper: Shape<ToImproperLimits, ToImproperQuestion> = {
  id: "frac.to-improper",
  version: 2,
  answerKind: "improper-fraction",
  readLimits: (raw) => readLimitsThat<ToImproperLimits>(readLimitFields(raw, { bottom: BOTTOM, whole: WHOLE }, {}), (l) => toImproperList(l).length),
  ...smallSpace({
    list: toImproperList,
    item: (question): Item<ToImproperQuestion> => ({ question, answer: toImproperAnswer(question) }),
    difficulty: (q) => q.bottom * 10_000 + q.whole * 100 + q.top,
    width: (q) => Math.max(mixedText(q.whole, q.top, q.bottom).length, toImproperAnswer(q).parts[0].value.length),
  }),
  answer: toImproperAnswer,
  solveAgain(rows) {
    const found = /^([1-9]\d*) ([1-9]\d*)[\/⁄]([1-9]\d*)$/.exec(expressionOf(rows) ?? "");
    const [whole, top, bottom] = found ? [Number(found[1]), Number(found[2]), Number(found[3])] : [0, 0, 0];
    if (!found || !within(bottom, BOTTOM) || !within(whole, WHOLE) || top >= bottom) return null;
    const value = valueOf(found[0]);
    if (!value || value.bottom !== BigInt(bottom)) return null;
    return { question: { whole, top, bottom }, answer: fractionAnswer("improper-fraction", improperOf(value)) };
  },
  steps({ whole, top, bottom }) {
    const parts = `${fractionText(whole * bottom, bottom)} + ${fractionText(top, bottom)}`;
    const answer = fractionText(whole * bottom + top, bottom);
    return [line(`${mixedText(whole, top, bottom)} = ${parts}`), line(`${parts} = ${answer}`), line(answer)];
  },
  face: ({ whole, top, bottom }) => expressionFace(stackedMixedNumber(whole, top, bottom)),
};
