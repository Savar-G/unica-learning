import { expressionFace, fractionAnswer, fractionText, lcm, simplestText, stackedFraction } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const bounds = { bottom: { min: 2, max: 12 }, common: { min: 2, max: 132 } };
interface Limits { bottom: Range; common: Range }
interface Part { top: number; bottom: number }
interface Question { left: Part; sign: "+" | "−"; right: Part }

function terms({ left, sign, right }: Question) {
  const bottom = lcm(left.bottom, right.bottom);
  const a = left.top * (bottom / left.bottom), b = right.top * (bottom / right.bottom);
  const top = sign === "+" ? a + b : a - b;
  return { a, b, top, bottom };
}

const text = ({ top, bottom }: Part) => fractionText(top, bottom);
const answer = (q: Question) => fractionAnswer("fraction", simplestText(terms(q)));

function list({ bottom, common }: Limits): Question[] {
  const list: Question[] = [];
  for (let l = bottom.min; l <= bottom.max; l++) {
    for (let r = bottom.min; r <= bottom.max; r++) {
      if (l === r || !within(lcm(l, r), common)) continue;
      for (let a = 1; a < l; a++) for (let b = 1; b < r; b++) {
        const left = { top: a, bottom: l }, right = { top: b, bottom: r };
        list.push({ left, sign: "+", right });
        if (a * r >= b * l) list.push({ left, sign: "−", right });
      }
    }
  }
  return list;
}

function readPart(raw: string) {
  const [top, bottom] = raw.split(/[/⁄]/).map(Number);
  return top < bottom && within(bottom, bounds.bottom) ? { top, bottom } : null;
}

export const fractionAddSubReview: Shape<Limits, Question> = {
  id: "frac.add-sub-review",
  version: 1,
  answerKind: "fraction",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, {}), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty(q) {
      const { bottom } = terms(q);
      return bottom * 2 + Number(q.sign === "−");
    },
    width(q) {
      return answer(q).parts[0].value.length * 100 + text(q.left).length + text(q.right).length;
    },
  }),
  answer,
  solveAgain(rows) {
    const expression = expressionOf(rows)?.trim() ?? "";
    const parts = /^([1-9]\d*[/⁄][1-9]\d*) *([+−-]) *([1-9]\d*[/⁄][1-9]\d*)$/.exec(expression);
    if (!parts) return null;
    const left = readPart(parts[1]), right = readPart(parts[3]), sign = parts[2] === "+" ? "+" : "−";
    if (!left || !right || left.bottom === right.bottom) return null;
    const value = valueOf(expression), key = value && simplestOf(value);
    return key === null ? null : { question: { left, sign, right }, answer: fractionAnswer("fraction", key) };
  },
  steps(q) {
    const sign = q.sign === "+" ? "+" : "-";
    const { a, b, top, bottom } = terms(q);
    const original = `${text(q.left)} ${sign} ${text(q.right)}`;
    const shared = `${fractionText(a, bottom)} ${sign} ${fractionText(b, bottom)}`;
    const combined = fractionText(top, bottom), key = answer(q).parts[0].value;
    return [`${original} = ${shared}`, `${shared} = ${combined}`, ...(combined === key ? [] : [`${combined} = ${key}`]), key]
      .map(text => ({ text, marks: [] }));
  },
  face(q) {
    return expressionFace({
      kind: "row", items: [stackedFraction(q.left.top, q.left.bottom),
        { kind: "sign", sign: q.sign }, stackedFraction(q.right.top, q.right.bottom)],
    });
  },
};
