// Binary sums of ordered whole numbers, proper fractions and mixed numbers. Printed operands use lowest terms.
import type { Notation, NumberNode } from "../notation";
import { pick } from "../hash";
import { expressionFace, fractionAnswer, fractionText, gcd, lcm, mixedText, simplestText } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { isExactly, readLimitFields, readLimitsThat, within, type Item, type Range, type Shape } from "./shape";

const BOTTOM = { min: 2, max: 20 };
const WHOLE = { min: 1, max: 12 };
const COMMON = { min: 2, max: 380 };
const OPERANDS = ["fraction", "mixed", "whole", "fraction-or-mixed", "any"] as const;
const RELATIONS = ["equal", "double", "multiple", "shared", "coprime", "unlike", "any"] as const;
const REGROUP = ["below", "exact", "above", "at-least-one", "any"] as const;
const REDUCTION = ["required", "none", "any"] as const;
type OperandKind = "fraction" | "mixed" | "whole";

interface Limits {
  bottom: Range;
  whole: Range;
  common: Range;
  left: (typeof OPERANDS)[number];
  right: (typeof OPERANDS)[number];
  relation: (typeof RELATIONS)[number];
  regroup: (typeof REGROUP)[number];
  reduction: (typeof REDUCTION)[number];
  pairs: "any" | [number, number][];
}

interface Operand {
  whole: number;
  top: number;
  bottom: number;
}

interface Question {
  operands: [Operand, Operand];
}

const proper = (top: number, bottom: number) => top > 0 && top < bottom && within(bottom, BOTTOM) && gcd(top, bottom) === 1;
const kind = (a: Operand): OperandKind => a.top === 0 ? "whole" : a.whole === 0 ? "fraction" : "mixed";
const allows = (limit: Limits["left"], form: OperandKind) =>
  limit === "any" || limit === form || (limit === "fraction-or-mixed" && form !== "whole");

function relation(a: number, b: number) {
  const [low, high] = a < b ? [a, b] : [b, a];
  if (low === high) return "equal";
  if (high % low === 0) return high === 2 * low ? "double" : "multiple";
  return gcd(low, high) === 1 ? "coprime" : "shared";
}

function relationAllows(limit: Limits["relation"], a: number, b: number): boolean {
  if (limit === "any") return true;
  if (a === 1 || b === 1) return false;
  const actual = relation(a, b);
  return limit === actual || (limit === "multiple" && actual === "double") || (limit === "unlike" && actual !== "equal");
}

function sumOf(a: Operand, b: Operand) {
  const bottom = lcm(a.bottom, b.bottom);
  const left = a.top * (bottom / a.bottom);
  const right = b.top * (bottom / b.bottom);
  return { bottom, left, right, top: left + right };
}

function denominatorPairs(raw: Record<string, unknown>, name: string) {
  const input: unknown = raw[name];
  if (input === "any") return { value: input };
  const problem = { problem: "pairs must be any or a sorted list of distinct denominator pairs" };
  if (!Array.isArray(input) || !input.length || input.length > 190) return problem;
  const pairs: [number, number][] = [];
  let previous = 0;
  for (const pair of input) {
    if (!Array.isArray(pair) || pair.length !== 2) return problem;
    const [low, high]: unknown[] = pair;
    if (typeof low !== "number" || typeof high !== "number" || !Number.isInteger(low) ||
      !Number.isInteger(high) || !within(low, BOTTOM) || !within(high, BOTTOM) || low > high) return problem;
    const key = low * 21 + high;
    if (key <= previous) return problem;
    previous = key;
    pairs.push([low, high]);
  }
  return { value: pairs };
}

function denominatorsFit(a: number, b: number, limits: Limits): boolean {
  if (!relationAllows(limits.relation, a, b) || !within(lcm(a, b), limits.common)) return false;
  const [low, high] = a < b ? [a, b] : [b, a];
  return limits.pairs === "any" || limits.pairs.some(([first, second]) => first === low && second === high);
}

type ResultLimits = Pick<Limits, "regroup" | "reduction">;
const ANY_RESULT: ResultLimits = { regroup: "any", reduction: "any" };

function fractionPartsFit(top: number, bottom: number, limits: ResultLimits, carryOrReduce: boolean): boolean {
  const regroup = top < bottom ? "below" : top === bottom ? "exact" : "above";
  const reduction = top % bottom !== 0 && gcd(top, bottom) > 1 ? "required" : "none";
  return (!carryOrReduce || regroup === "above" || reduction === "required") &&
    (limits.regroup === "any" || limits.regroup === regroup || (limits.regroup === "at-least-one" && regroup !== "below")) &&
    (limits.reduction === "any" || limits.reduction === reduction);
}

function fits(a: Operand, b: Operand, limits: Limits, carryOrReduce: boolean): boolean {
  const { top, bottom } = sumOf(a, b);
  return denominatorsFit(a.bottom, b.bottom, limits) && fractionPartsFit(top, bottom, limits, carryOrReduce);
}

const show = ({ whole, top, bottom }: Operand) =>
  top === 0 ? String(whole) : whole === 0 ? fractionText(top, bottom) : mixedText(whole, top, bottom);

function answer({ operands: [a, b] }: Question) {
  const { top, bottom } = sumOf(a, b);
  return fractionAnswer("fraction", simplestText({ top: (a.whole + b.whole) * bottom + top, bottom }));
}

const difficulty = ({ operands: [a, b] }: Question) => {
  const { top, bottom } = sumOf(a, b);
  return (a.whole + b.whole) * 5000 + bottom * 10 + (top >= bottom ? 2 : 0) + (gcd(top, bottom) > 1 ? 1 : 0);
};

const digits = (n: number) => String(n).length;
const widthOf = ({ operands: [a, b] }: Question) => {
  const operandWidth = (x: Operand) => (x.whole > 0 ? digits(x.whole) + 1 : 0) + (x.top > 0 ? digits(x.bottom) + 1 : 0);
  return operandWidth(a) + operandWidth(b);
};
const item = (question: Question) => ({ question, answer: answer(question) });

interface Part {
  bottom: number;
  whole: Range;
}

function parts(limit: Limits["left"], bounds: Limits): Part[] {
  const parts: Part[] = [];
  if (allows(limit, "whole")) parts.push({ bottom: 1, whole: bounds.whole });
  for (let bottom = bounds.bottom.min; bottom <= bounds.bottom.max; bottom++) {
    if (allows(limit, "fraction")) parts.push({ bottom, whole: { min: 0, max: 0 } });
    if (allows(limit, "mixed")) parts.push({ bottom, whole: bounds.whole });
  }
  return parts;
}

const number = (part: Part, top: number, whole: number): Operand => ({ top, bottom: part.bottom, whole });
const span = ({ min, max }: Range) => max - min + 1;
const topStart = (part: Part) => part.bottom === 1 ? 0 : 1;
const topCount = (part: Part) => Math.max(1, part.bottom - 1);

interface Group {
  end: number;
  a: Part;
  b: Part;
  /** Positions in this denominator pair's grid of numerators. Whole parts are indexed separately. */
  tops: Uint16Array;
}

// Regrouping and reduction depend on the fraction parts. Index the whole-number choices inside each matching pair.
function pool(limits: Limits, carryOrReduce: boolean) {
  const groups: Group[] = [];
  let count = 0;
  let easiest = Infinity, hardest = -Infinity;
  let widest: Question | undefined;
  let width = -1;
  const right = parts(limits.right, limits);
  for (const a of parts(limits.left, limits)) for (const b of right) {
    if (!denominatorsFit(a.bottom, b.bottom, limits)) continue;
    const bottom = lcm(a.bottom, b.bottom);
    const tops: number[] = [];
    for (let i = 0; i < topCount(a); i++) for (let j = 0; j < topCount(b); j++) {
      const left = i + topStart(a), right = j + topStart(b);
      if (gcd(left, a.bottom) !== 1 || gcd(right, b.bottom) !== 1) continue;
      const sum = left * (bottom / a.bottom) + right * (bottom / b.bottom);
      if (!fractionPartsFit(sum, bottom, limits, carryOrReduce)) continue;
      tops.push(i * topCount(b) + j);
      const low: Question = { operands: [number(a, left, a.whole.min), number(b, right, b.whole.min)] };
      const high: Question = { operands: [number(a, left, a.whole.max), number(b, right, b.whole.max)] };
      easiest = Math.min(easiest, difficulty(low));
      hardest = Math.max(hardest, difficulty(high));
      const measured = answer(high).parts[0].value.length * 100 + widthOf(high);
      if (measured > width) { width = measured; widest = high; }
    }
    if (tops.length) {
      count += tops.length * span(a.whole) * span(b.whole);
      groups.push({ end: count, a, b, tops: Uint16Array.from(tops) });
    }
  }
  return {
    count, easiest, hardest, widest, seedIndependent: true as const,
    at(index: number): Item<Question> {
      let low = 0, high = groups.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (index < groups[mid].end) high = mid;
        else low = mid + 1;
      }
      const { a, b, tops } = groups[low];
      const offset = index - (groups[low - 1]?.end ?? 0);
      const rightWholes = span(b.whole), wholePairs = span(a.whole) * rightWholes;
      const topIndex = tops[Math.floor(offset / wholePairs)], wholeIndex = offset % wholePairs;
      return item({ operands: [
        number(a, topStart(a) + Math.floor(topIndex / topCount(b)), a.whole.min + Math.floor(wholeIndex / rightWholes)),
        number(b, topStart(b) + topIndex % topCount(b), b.whole.min + wholeIndex % rightWholes),
      ] });
    },
  };
}

const ordinaryPools = new WeakMap<Limits, ReturnType<typeof pool>>();
const carryOrReducePools = new WeakMap<Limits, ReturnType<typeof pool>>();
function spaceFor(limits: Limits, carryOrReduce: boolean) {
  const pools = carryOrReduce ? carryOrReducePools : ordinaryPools;
  const existing = pools.get(limits);
  if (existing) return existing;
  const space = pool(limits, carryOrReduce);
  pools.set(limits, space);
  return space;
}

const num = (n: number): NumberNode => ({ kind: "num", text: String(n) });
function notation({ whole, top, bottom }: Operand): Notation {
  if (!top) return num(whole);
  if (whole) return { kind: "mixed", whole: num(whole), num: num(top), den: num(bottom) };
  return { kind: "frac", form: "stacked", num: num(top), den: num(bottom) };
}

function readOperand(text: string): Operand | null {
  const mix = /^(?:([1-9]\d*) )?([1-9]\d*)[/⁄]([1-9]\d*)$/.exec(text);
  if (mix) {
    const whole = Number(mix[1] ?? 0), top = Number(mix[2]), bottom = Number(mix[3]);
    return proper(top, bottom) && (whole === 0 || within(whole, WHOLE)) ? { whole, top, bottom } : null;
  }
  const whole = Number(text);
  return /^[1-9]\d*$/.test(text) && within(whole, WHOLE) ? { whole, top: 0, bottom: 1 } : null;
}

function shapeOf(id: string, version: number, carryOrReduce: boolean): Shape<Limits, Question> {
  return {
    id,
    version,
    answerKind: "fraction",
    readLimits(raw) {
      return readLimitsThat<Limits>(readLimitFields(raw, { bottom: BOTTOM, whole: WHOLE, common: COMMON }, {
        left: OPERANDS, right: OPERANDS, relation: RELATIONS, regroup: REGROUP, reduction: REDUCTION,
      }, {}, { pairs: denominatorPairs }), (limits) => spaceFor(limits, carryOrReduce).count);
    },
    count: (limits) => spaceFor(limits, carryOrReduce).count,
    space: (limits) => spaceFor(limits, carryOrReduce),
    generate(limits, seed) {
      const space = spaceFor(limits, carryOrReduce);
      return space.at(pick(seed, space.count));
    },
    contains(given, limits) {
      if (typeof given !== "object" || given === null || !("operands" in given) || !Array.isArray(given.operands) || given.operands.length !== 2) return false;
      const read = (operand: unknown): Operand | null => {
        if (typeof operand !== "object" || operand === null || !("whole" in operand) || !("top" in operand) || !("bottom" in operand)) return null;
        const { whole, top, bottom } = operand;
        if (typeof whole !== "number" || typeof top !== "number" || typeof bottom !== "number" || ![whole, top, bottom].every(Number.isSafeInteger)) return null;
        if (whole !== 0 && !within(whole, limits.whole)) return null;
        if (!(top === 0 ? whole > 0 && bottom === 1 : proper(top, bottom) && within(bottom, limits.bottom))) return null;
        return { whole, top, bottom };
      };
      const a = read(given.operands[0]), b = read(given.operands[1]);
      return !!a && !!b && allows(limits.left, kind(a)) && allows(limits.right, kind(b)) &&
        fits(a, b, limits, carryOrReduce) && isExactly(given, { operands: [a, b] });
    },
    difficulty,
    difficultyRange(limits) {
      const { easiest, hardest } = spaceFor(limits, carryOrReduce);
      return { easiest, hardest };
    },
    worstCase(limits) {
      const { widest } = spaceFor(limits, carryOrReduce);
      if (!widest) throw new Error("No fraction sum meets the limits");
      return item(widest);
    },
    answer,
    solveAgain(rows) {
      const expression = expressionOf(rows)?.trim();
      if (!expression) return null;
      const parts = expression.split(/ *\+ */);
      if (parts.length !== 2) return null;
      const a = readOperand(parts[0]), b = readOperand(parts[1]);
      if (!a || !b || (a.top === 0 && b.top === 0)) return null;
      if (carryOrReduce) {
        const { top, bottom } = sumOf(a, b);
        if (!fractionPartsFit(top, bottom, ANY_RESULT, true)) return null;
      }
      const value = valueOf(expression), text = value && simplestOf(value);
      return text === null ? null : { question: { operands: [a, b] }, answer: fractionAnswer("fraction", text) };
    },
    steps(q) {
      const [a, b] = q.operands;
      const { top, bottom, left, right } = sumOf(a, b);
      const start = `${show(a)} + ${show(b)}`;
      const rewrite = (x: Operand, n: number) => x.top === 0 ? show(x) : show({ whole: x.whole, top: n, bottom });
      const common = `${rewrite(a, left)} + ${rewrite(b, right)}`;
      const whole = a.whole + b.whole;
      const total = top >= bottom && whole > 0
        ? `${whole} + ${fractionText(top, bottom)}`
        : whole > 0 ? mixedText(whole, top, bottom) : fractionText(top, bottom);
      const result = answer(q).parts[0].value;
      const lines = [...(start === common ? [] : [`${start} = ${common}`]), `${common} = ${total}`, ...(total === result ? [] : [`${total} = ${result}`]), result];
      return lines.map(text => ({ text, marks: [] }));
    },
    face({ operands: [a, b] }) {
      return expressionFace({ kind: "row", items: [notation(a), { kind: "sign", sign: "+" }, notation(b)] });
    },
  };
}

export const fractionAdd = shapeOf("frac.add", 2, false);
export const fractionAddCarryOrReduce = shapeOf("frac.add-carry-or-reduce", 1, true);
