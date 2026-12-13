// A quotient of two ordered operands, keeping whole parts and printed fraction parts separate.
import { pick } from "../hash";
import type { Notation } from "../notation";
import { expressionFace, fractionAnswer, fractionText, gcd, mixedText, simplestText, stackedFraction, stackedMixedNumber } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { isExactly, readLimitFields, readLimitsThat, wholeFields, within, type Range, type Shape } from "./shape";

const BOTTOM = { min: 2, max: 20 }, WHOLE = { min: 1, max: 12 };
const FORMS = ["whole", "fraction", "mixed", "fraction-or-mixed", "whole-or-fraction", "any"] as const;
const CANCEL = ["allowed", "only"] as const;
const RESULT = ["any", "mixed"] as const;
type Form = (typeof FORMS)[number];
type Kind = "whole" | "fraction" | "mixed";
interface Operand { whole: number; top: number; bottom: number }
interface Question { left: Operand; right: Operand }
interface Limits {
  bottom: Range;
  whole: Range;
  left: Form;
  right: Form;
  cancel: (typeof CANCEL)[number];
  result: (typeof RESULT)[number];
}

const kind = ({ top, whole }: Operand): Kind => top === 0 ? "whole" : whole === 0 ? "fraction" : "mixed";
const permits = (form: Form, actual: Kind) => form === "any" || form === actual ||
  (form === "fraction-or-mixed" && actual !== "whole") || (form === "whole-or-fraction" && actual !== "mixed");
const numerator = ({ whole, top, bottom }: Operand) => whole * bottom + top;
const answer = ({ left, right }: Question) =>
  fractionAnswer("fraction", simplestText({ top: numerator(left) * right.bottom, bottom: left.bottom * numerator(right) }));
const item = (question: Question) => ({ question, answer: answer(question) });

const show = ({ whole, top, bottom }: Operand) =>
  top === 0 ? String(whole) : whole === 0 ? fractionText(top, bottom) : mixedText(whole, top, bottom);

function notation({ whole, top, bottom }: Operand): Notation {
  if (!top) return { kind: "num", text: String(whole) };
  return whole ? stackedMixedNumber(whole, top, bottom) : stackedFraction(top, bottom);
}

function operandOkay(x: Operand, whole: Range, bottom: Range) {
  if (x.whole !== 0 && !within(x.whole, whole)) return false;
  return x.top === 0 ? x.whole > 0 && x.bottom === 1 : x.top > 0 && x.top < x.bottom && within(x.bottom, bottom) && gcd(x.top, x.bottom) === 1;
}

function readOperand(text: string) {
  const matched = /^(?:([1-9]\d*) )?([1-9]\d*)[/⁄]([1-9]\d*)$/.exec(text);
  const candidate = matched
    ? { whole: Number(matched[1] ?? 0), top: Number(matched[2]), bottom: Number(matched[3]) }
    : /^[1-9]\d*$/.test(text) ? { whole: Number(text), top: 0, bottom: 1 } : null;
  return candidate && operandOkay(candidate, WHOLE, BOTTOM) ? candidate : null;
}

interface Choice {
  operand: Operand;
  numerator: number;
  denominator: number;
  width: number;
}

const asChoice = (operand: Operand): Choice => {
  const { whole, top, bottom } = operand;
  const width = (whole ? String(whole).length + 1 : 0) + (top ? String(bottom).length + 1 : 0);
  return { operand, numerator: numerator(operand), denominator: bottom, width };
};

function choices(form: Form, limits: Limits): Choice[] {
  const list: Choice[] = [];
  const anyWhole = permits(form, "whole");
  const anyFraction = permits(form, "fraction");
  const anyMixed = permits(form, "mixed");
  if (anyWhole) for (let whole = limits.whole.min; whole <= limits.whole.max; whole++) list.push(asChoice({ whole, top: 0, bottom: 1 }));
  for (let bottom = limits.bottom.min; bottom <= limits.bottom.max; bottom++) for (let top = 1; top < bottom; top++) {
    if (gcd(top, bottom) !== 1) continue;
    if (anyFraction) list.push(asChoice({ whole: 0, top, bottom }));
    if (anyMixed) for (let whole = limits.whole.min; whole <= limits.whole.max; whole++) list.push(asChoice({ whole, top, bottom }));
  }
  return list;
}

function cancellationCount(a: Choice, b: Choice) {
  return Number(gcd(a.numerator, b.numerator) > 1) + Number(gcd(b.denominator, a.denominator) > 1);
}

const leastCancellations = (mode: Limits["cancel"]) => mode === "only" ? 1 : 0;
const hasFraction = (a: Choice, b: Choice) => a.denominator > 1 || b.denominator > 1;
const isMixed = (top: number, bottom: number) => top > bottom && top % bottom !== 0;
const score = (a: Choice, b: Choice, cancellations: number) =>
  (a.operand.whole + b.operand.whole) * 10_000 + cancellations * 1000 + a.denominator * b.denominator;

function matches(a: Choice, b: Choice, limits: Limits) {
  return hasFraction(a, b) && cancellationCount(a, b) >= leastCancellations(limits.cancel) &&
    (limits.result === "any" || isMixed(a.numerator * b.denominator, a.denominator * b.numerator));
}

const digits = (n: number) => n < 10 ? 1 : n < 100 ? 2 : n < 1000 ? 3 : n < 10_000 ? 4 : 5;
function keyWidth(top: number, bottom: number) {
  if (top % bottom === 0) return digits(top / bottom);
  const factor = gcd(top, bottom);
  const whole = Math.floor(top / bottom);
  return (whole > 0 ? digits(whole) + 1 : 0) + digits((top % bottom) / factor) + 1 + digits(bottom / factor);
}

function buildPool(limits: Limits) {
  const blocks: { left: Choice; end: number }[] = [];
  const right = choices(limits.right, limits);
  const threshold = leastCancellations(limits.cancel);
  let count = 0, easiest = Infinity, hardest = -Infinity, width = -1;
  let widest: Question | undefined;
  for (const a of choices(limits.left, limits)) {
    const start = count;
    for (const b of right) {
      if (!hasFraction(a, b)) continue;
      const top = a.numerator * b.denominator, bottom = a.denominator * b.numerator;
      if (limits.result === "mixed" && !isMixed(top, bottom)) continue;
      const cancels = cancellationCount(a, b);
      if (cancels < threshold) continue;
      count++;
      const difficulty = score(a, b, cancels);
      easiest = Math.min(easiest, difficulty);
      hardest = Math.max(hardest, difficulty);
      const size = keyWidth(top, bottom) * 100 + a.width + b.width;
      if (size > width) { width = size; widest = { left: a.operand, right: b.operand }; }
    }
    if (count > start) blocks.push({ left: a, end: count });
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
      const { left } = blocks[low];
      let offset = index - (blocks[low - 1]?.end ?? 0);
      for (const b of right) if (matches(left, b, limits) && offset-- === 0) return item({ left: left.operand, right: b.operand });
      throw Error("No fraction quotient at this index");
    },
  };
}

const pools = new WeakMap<Limits, ReturnType<typeof buildPool>>();
function pool(limits: Limits) {
  const found = pools.get(limits);
  if (found) return found;
  const made = buildPool(limits);
  pools.set(limits, made);
  return made;
}

export const fractionDivide: Shape<Limits, Question> = {
  id: "frac.div",
  version: 2,
  answerKind: "fraction",
  readLimits(raw) {
    const fields = readLimitFields(raw, { bottom: BOTTOM, whole: WHOLE }, {
      left: FORMS, right: FORMS, cancel: CANCEL, result: RESULT,
    });
    return readLimitsThat<Limits>(fields, limits => pool(limits).count);
  },
  count: limits => pool(limits).count,
  space: pool,
  generate(limits, seed) {
    const space = pool(limits);
    return space.at(pick(seed, space.count));
  },
  contains(given, limits) {
    if (!given || typeof given !== "object" || !("left" in given) || !("right" in given)) return false;
    const left = wholeFields(given.left, ["whole", "top", "bottom"]), right = wholeFields(given.right, ["whole", "top", "bottom"]);
    if (!left || !right || !operandOkay(left, limits.whole, limits.bottom) || !operandOkay(right, limits.whole, limits.bottom)) return false;
    return isExactly(given, { left, right }) && permits(limits.left, kind(left)) && permits(limits.right, kind(right)) &&
      matches(asChoice(left), asChoice(right), limits);
  },
  difficulty({ left, right }) {
    const a = asChoice(left), b = asChoice(right);
    return score(a, b, cancellationCount(a, b));
  },
  difficultyRange(limits) {
    const { easiest, hardest } = pool(limits);
    return { easiest, hardest };
  },
  worstCase(limits) {
    const { widest } = pool(limits);
    if (!widest) throw Error("No fraction quotient meets the limits");
    return item(widest);
  },
  answer,
  solveAgain(rows) {
    const expression = expressionOf(rows)?.trim();
    if (!expression) return null;
    const terms = expression.split(/ *÷ */);
    if (terms.length !== 2) return null;
    const left = readOperand(terms[0]), right = readOperand(terms[1]);
    if (!left || !right || !(left.top || right.top)) return null;
    const result = valueOf(expression), text = result && simplestOf(result);
    return text === null ? null : { question: { left, right }, answer: fractionAnswer("fraction", text) };
  },
  steps(q) {
    const { left, right } = q;
    const a = numerator(left), b = numerator(right), c = left.bottom, d = right.bottom;
    const first = gcd(a, b), second = gcd(d, c);
    const original = `${show(left)} ÷ ${show(right)}`;
    const improper = `${fractionText(a, c)} ÷ ${fractionText(b, d)}`;
    const reciprocal = `${fractionText(a, c)} × ${fractionText(d, b)}`;
    const cancelled = `${fractionText(a / first, c / second)} × ${fractionText(d / second, b / first)}`;
    const product = fractionText((a / first) * (d / second), (c / second) * (b / first));
    const result = answer(q).parts[0].value;
    return [
      ...(original === improper ? [] : [`${original} = ${improper}`]),
      `${improper} = ${reciprocal}`,
      ...(reciprocal === cancelled ? [] : [`${reciprocal} = ${cancelled}`]),
      `${cancelled} = ${product}`,
      ...(product === result ? [] : [`${product} = ${result}`]),
      result,
    ].map(text => ({ text, marks: [] }));
  },
  face(q) {
    return expressionFace({ kind: "row", items: [notation(q.left), { kind: "sign", sign: "÷" }, notation(q.right)] });
  },
};
