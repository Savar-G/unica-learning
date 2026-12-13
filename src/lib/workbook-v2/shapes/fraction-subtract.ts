// Binary subtraction keeps the printed operands in order. A borrow is a difference of the aligned fraction
// parts below zero, so the first operand must have a whole available after subtracting the second whole part.
import { pick } from "../hash";
import type { Notation } from "../notation";
import { expressionFace, fractionAnswer, fractionText, gcd, lcm, mixedText, simplestText, stackedFraction, stackedMixedNumber } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { isExactly, readLimitFields, readLimitsThat, wholeFields, within, type Range, type Shape } from "./shape";

const BOTTOM = { min: 2, max: 20 };
const WHOLE = { min: 1, max: 12 };
const COMMON = { min: 2, max: 380 };
const TYPES = ["fraction", "mixed", "whole", "fraction-or-mixed", "any"] as const;
const RELATIONS = ["equal", "multiple", "coprime", "unlike", "any"] as const;
const MODES = ["never", "only", "allowed"] as const;
type Mode = (typeof MODES)[number];
type Kind = "fraction" | "mixed" | "whole";
type Form = (typeof TYPES)[number];

interface Limits {
  bottom: Range;
  whole: Range;
  common: Range;
  left: Form;
  right: Form;
  relation: (typeof RELATIONS)[number];
  borrow: Mode;
  reduces: Mode;
  equalWholes: Mode;
  zero: Mode;
}
interface Operand { whole: number; top: number; bottom: number }
interface Question { left: Operand; right: Operand }

const modeAllows = (mode: Mode, actual: boolean) => mode === "allowed" || (mode === "only") === actual;
const shapeOf = (term: Operand): Kind => term.top === 0 ? "whole" : term.whole === 0 ? "fraction" : "mixed";
const formAllows = (form: Form, actual: Kind) =>
  form === "any" || form === actual || (form === "fraction-or-mixed" && actual !== "whole");

function relationAllows(relation: Limits["relation"], a: number, b: number) {
  if (relation === "any") return true;
  if (a === 1 || b === 1) return false;
  if (relation === "equal") return a === b;
  if (a === b) return false;
  if (relation === "multiple") return Math.max(a, b) % Math.min(a, b) === 0;
  return relation === "unlike" || gcd(a, b) === 1;
}

function aligned({ left, right }: Question) {
  const bottom = lcm(left.bottom, right.bottom);
  const a = left.top * bottom / left.bottom, b = right.top * bottom / right.bottom;
  return { bottom, a, b, delta: a - b };
}

const owed = (delta: number) => delta < 0 ? 1 : 0;
const reduces = (delta: number, bottom: number) => delta !== 0 && gcd(delta, bottom) > 1;

function answer(q: Question) {
  const { bottom, delta } = aligned(q);
  return fractionAnswer("fraction", simplestText({ top: (q.left.whole - q.right.whole) * bottom + delta, bottom }));
}

const show = ({ whole, top, bottom }: Operand) =>
  top === 0 ? String(whole) : whole === 0 ? fractionText(top, bottom) : mixedText(whole, top, bottom);
const item = (question: Question) => ({ question, answer: answer(question) });
const score = (wholeSum: number, bottom: number, delta: number) =>
  owed(delta) * 200_000 + wholeSum * 5000 + bottom * 10 + Number(reduces(delta, bottom));
const shownWidth = ({ whole, top, bottom }: Operand) =>
  (whole ? String(whole).length + 1 : 0) + (top ? String(bottom).length + 1 : 0);
const width = (q: Question) => answer(q).parts[0].value.length * 100 + shownWidth(q.left) + shownWidth(q.right);

interface Parts { bottom: number; kind: Kind; whole: Range }
interface WholePair { left: number; right: number }

function parts(form: Form, { bottom, whole }: Limits): Parts[] {
  const sets: Parts[] = [];
  if (formAllows(form, "whole")) sets.push({ bottom: 1, kind: "whole", whole });
  for (let d = bottom.min; d <= bottom.max; d++) {
    if (formAllows(form, "fraction")) sets.push({ bottom: d, kind: "fraction", whole: { min: 0, max: 0 } });
    if (formAllows(form, "mixed")) sets.push({ bottom: d, kind: "mixed", whole });
  }
  return sets;
}

function eligibleWholes(deltaSign: number, a: number, b: number, limits: Limits) {
  const difference = a - b;
  const zero = difference === 0 && deltaSign === 0;
  return difference >= owed(deltaSign) && modeAllows(limits.equalWholes, difference === 0) && modeAllows(limits.zero, zero);
}

function wholePairs(left: Parts, right: Parts, sign: number, limits: Limits) {
  const pairs: WholePair[] = [];
  let easiest: WholePair | undefined, hardest: WholePair | undefined, widest: WholePair | undefined;
  for (let a = left.whole.min; a <= left.whole.max; a++) for (let b = right.whole.min; b <= right.whole.max; b++) {
    if (!eligibleWholes(sign, a, b, limits)) continue;
    const pair = { left: a, right: b };
    pairs.push(pair);
    if (!easiest || a + b < easiest.left + easiest.right) easiest = pair;
    if (!hardest || a + b > hardest.left + hardest.right) hardest = pair;
    if (!widest || a - b > widest.left - widest.right || (a - b === widest.left - widest.right && a > widest.left)) widest = pair;
  }
  return { pairs, easiest, hardest, widest };
}

const firstTop = (p: Parts) => p.kind === "whole" ? 0 : 1;
const topCount = (p: Parts) => Math.max(p.bottom - 1, 1);
const questionOf = (left: Parts, right: Parts, i: number, j: number, pair: WholePair): Question => ({
  left: { whole: pair.left, top: firstTop(left) + i, bottom: left.bottom },
  right: { whole: pair.right, top: firstTop(right) + j, bottom: right.bottom },
});

interface Block {
  end: number;
  left: Parts;
  right: Parts;
  tops: Uint16Array;
  pairs: WholePair[];
}

/** The whole-part constraints change only with the sign of the difference of the fraction parts. */
function makePool(limits: Limits) {
  const blocks: Block[] = [];
  const rightParts = parts(limits.right, limits);
  const knownWholes = new Map<string, ReturnType<typeof wholePairs>>();
  let count = 0, easiest = Infinity, hardest = -Infinity;
  let widest: Question | undefined;
  let measured = -1;
  for (const left of parts(limits.left, limits)) for (const right of rightParts) {
    const bottom = lcm(left.bottom, right.bottom);
    if (!within(bottom, limits.common) || !relationAllows(limits.relation, left.bottom, right.bottom)) continue;
    for (const sign of [-1, 0, 1]) {
      if (!modeAllows(limits.borrow, sign < 0)) continue;
      const key = `${left.kind} ${right.kind} ${sign}`;
      let possible = knownWholes.get(key);
      if (!possible) { possible = wholePairs(left, right, sign, limits); knownWholes.set(key, possible); }
      const { pairs, easiest: low, hardest: high, widest: large } = possible;
      if (!low || !high || !large) continue;
      const tops: number[] = [];
      for (let i = 0; i < topCount(left); i++) for (let j = 0; j < topCount(right); j++) {
        const a = firstTop(left) + i, b = firstTop(right) + j;
        if (gcd(a, left.bottom) !== 1 || gcd(b, right.bottom) !== 1) continue;
        const delta = a * bottom / left.bottom - b * bottom / right.bottom;
        if (Math.sign(delta) !== sign || !modeAllows(limits.reduces, reduces(delta, bottom))) continue;
        tops.push(i * topCount(right) + j);
        easiest = Math.min(easiest, score(low.left + low.right, bottom, delta));
        hardest = Math.max(hardest, score(high.left + high.right, bottom, delta));
        for (const pair of [large, high]) {
          const current = questionOf(left, right, i, j, pair);
          const currentWidth = width(current);
          if (currentWidth > measured) { measured = currentWidth; widest = current; }
        }
      }
      if (tops.length) {
        count += tops.length * pairs.length;
        blocks.push({ end: count, left, right, tops: Uint16Array.from(tops), pairs });
      }
    }
  }
  return {
    count, easiest, hardest, widest, seedIndependent: true as const,
    at(index: number) {
      let low = 0, high = blocks.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (index < blocks[mid].end) high = mid;
        else low = mid + 1;
      }
      const { left, right, tops, pairs } = blocks[low];
      const offset = index - (blocks[low - 1]?.end ?? 0);
      const top = tops[Math.floor(offset / pairs.length)];
      return item(questionOf(left, right, Math.floor(top / topCount(right)), top % topCount(right), pairs[offset % pairs.length]));
    },
  };
}

const pools = new WeakMap<Limits, ReturnType<typeof makePool>>();
function pool(limits: Limits) {
  const found = pools.get(limits);
  if (found) return found;
  const made = makePool(limits);
  pools.set(limits, made);
  return made;
}

function operandOkay(x: Operand, whole: Range, bottom: Range) {
  if (x.whole !== 0 && !within(x.whole, whole)) return false;
  return x.top === 0 ? x.whole > 0 && x.bottom === 1 : x.top > 0 && x.top < x.bottom && within(x.bottom, bottom) && gcd(x.top, x.bottom) === 1;
}

function readOperand(text: string) {
  const parts = /^(?:([1-9]\d*) )?([1-9]\d*)[/⁄]([1-9]\d*)$/.exec(text);
  const x = parts
    ? { whole: Number(parts[1] ?? 0), top: Number(parts[2]), bottom: Number(parts[3]) }
    : /^[1-9]\d*$/.test(text) ? { whole: Number(text), top: 0, bottom: 1 } : null;
  return x && operandOkay(x, WHOLE, BOTTOM) ? x : null;
}

function notation({ whole, top, bottom }: Operand): Notation {
  if (!top) return { kind: "num", text: String(whole) };
  return whole ? stackedMixedNumber(whole, top, bottom) : stackedFraction(top, bottom);
}

export const fractionSubtract: Shape<Limits, Question> = {
  id: "frac.sub",
  version: 2,
  answerKind: "fraction",
  readLimits(raw) {
    const fields = readLimitFields(raw, { bottom: BOTTOM, whole: WHOLE, common: COMMON }, {
      left: TYPES, right: TYPES, relation: RELATIONS, borrow: MODES, reduces: MODES, equalWholes: MODES, zero: MODES,
    });
    return readLimitsThat<Limits>(fields, limits => pool(limits).count);
  },
  generate(limits, seed) {
    const space = pool(limits);
    return space.at(pick(seed, space.count));
  },
  count: limits => pool(limits).count,
  space: pool,
  contains(given, limits) {
    if (!given || typeof given !== "object" || !("left" in given) || !("right" in given)) return false;
    const left = wholeFields(given.left, ["whole", "top", "bottom"]), right = wholeFields(given.right, ["whole", "top", "bottom"]);
    if (!left || !right || !operandOkay(left, limits.whole, limits.bottom) || !operandOkay(right, limits.whole, limits.bottom)) return false;
    const q = { left, right };
    const { bottom, delta } = aligned(q);
    return isExactly(given, q) && formAllows(limits.left, shapeOf(left)) && formAllows(limits.right, shapeOf(right)) &&
      within(bottom, limits.common) && relationAllows(limits.relation, left.bottom, right.bottom) &&
      modeAllows(limits.borrow, delta < 0) && modeAllows(limits.reduces, reduces(delta, bottom)) &&
      eligibleWholes(Math.sign(delta), left.whole, right.whole, limits);
  },
  difficulty(q) {
    const { bottom, delta } = aligned(q);
    return score(q.left.whole + q.right.whole, bottom, delta);
  },
  difficultyRange(limits) {
    const { easiest, hardest } = pool(limits);
    return { easiest, hardest };
  },
  worstCase(limits) {
    const { widest } = pool(limits);
    if (!widest) throw Error("No fraction difference meets the limits");
    return item(widest);
  },
  answer,
  solveAgain(rows) {
    const expression = expressionOf(rows)?.trim();
    if (!expression) return null;
    const terms = expression.split(/ *[-−] */);
    if (terms.length !== 2) return null;
    const left = readOperand(terms[0]), right = readOperand(terms[1]);
    if (!left || !right || !(left.top || right.top)) return null;
    const exact = valueOf(expression), text = exact && simplestOf(exact);
    return text === null ? null : { question: { left, right }, answer: fractionAnswer("fraction", text) };
  },
  steps(q) {
    const { left, right } = q;
    const { bottom, a, b, delta } = aligned(q);
    const original = `${show(left)} - ${show(right)}`;
    const shared = `${show(a ? { ...left, top: a, bottom } : left)} - ${show(b ? { ...right, top: b, bottom } : right)}`;
    const borrow = owed(delta), whole = left.whole - right.whole - borrow, top = delta + borrow * bottom;
    const result = answer(q).parts[0].value;
    const raw = show({ whole, top, bottom });
    const split = `(${left.whole - borrow} - ${right.whole}) + (${a + borrow * bottom}/${bottom} - ${b}/${bottom})`;
    const lines = [
      ...(original === shared ? [] : [`${original} = ${shared}`]),
      ...(borrow ? [`${shared} = ${split}`, `${split} = ${raw}`] : [`${shared} = ${raw}`]),
      ...(raw === result ? [] : [`${raw} = ${result}`]),
      result,
    ];
    return lines.map(text => ({ text, marks: [] }));
  },
  face(q) {
    return expressionFace({ kind: "row", items: [notation(q.left), { kind: "sign", sign: "−" }, notation(q.right)] });
  },
};
