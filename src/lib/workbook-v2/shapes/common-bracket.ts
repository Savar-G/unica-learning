import { greatestCommonDivisor, type Answer, type Notation } from "../contract";
import { validExpression } from "../polynomial-answer";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Linear { slope: number; constant: number }
interface Bracket extends Linear { power: number; constantFirst: boolean }
interface Term { coefficient: number; hasX: boolean; brackets: Bracket[] }
interface Question { expression: string }
interface Factored { outer: number; xPower: number; first: Linear; firstPower: number; remainder: Linear | null }
interface Limits { expressions: string[] }

function linear(text: string): (Linear & { constantFirst: boolean }) | null {
  const normal = /^(-?[1-9]?[0-9]?)x([+-][1-9][0-9]?)$/.exec(text);
  if (normal) {
    const [, a, b] = normal;
    if (/^(-?0|1|-1)$/.test(a)) return null;
    return { slope: a === "-" ? -1 : Number(a || 1), constant: Number(b), constantFirst: false };
  }
  const reverse = /^(-?[1-9][0-9]?)([+-])([1-9][0-9]?)?x$/.exec(text);
  if (!reverse || reverse[3] === "1") return null;
  return { slope: Number(reverse[2] + (reverse[3] ?? 1)), constant: Number(reverse[1]), constantFirst: true };
}

function readTerm(text: string): Term | null {
  const prefix = /^([+-]?)([1-9][0-9]?)?(x)?/.exec(text)!;
  if (prefix[2] === "1") return null;
  const coefficient = Number((prefix[1] === "-" ? "-" : "") + (prefix[2] ?? "1"));
  const brackets: Bracket[] = [];
  let position = prefix[0].length;
  while (position < text.length) {
    const group = /^\(([^()]+)\)(?:\^([23]))?/.exec(text.slice(position));
    const terms = group && linear(group[1]);
    if (!group || !terms) return null;
    brackets.push({ ...terms, power: Number(group[2] ?? 1) });
    position += group[0].length;
  }
  return brackets.length >= 1 && brackets.reduce((sum, bracket) => sum + bracket.power, 0) <= 3
    ? { coefficient, hasX: Boolean(prefix[3]), brackets } : null;
}

function readSum(text: string): [Term, Term] | null {
  if (text.length > 60 || text.startsWith("+")) return null;
  let depth = 0;
  let split = 0;
  for (const [i, c] of [...text].entries()) {
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && i > 0 && (c === "+" || c === "-")) {
      if (split) return null;
      split = i;
    }
  }
  if (!split || depth !== 0) return null;
  const first = readTerm(text.slice(0, split)), second = readTerm(text.slice(split));
  return first && second ? [first, second] : null;
}

const signedCommon = ({ slope, constant }: Linear) => Math.sign(slope || constant) * greatestCommonDivisor(slope, constant);
const scaleBy = ({ slope, constant }: Linear, k: number): Linear => ({ slope: slope * k, constant: constant * k });
const sameLinear = (a: Linear, b: Linear) => a.slope === b.slope && a.constant === b.constant;
const primitive = (factor: Linear) => scaleBy(factor, 1 / signedCommon(factor));

interface Shared {
  first: Linear;
  firstPower: number;
  xPower: number;
}

function sharedFactors([a, b]: [Term, Term]): Shared | null {
  const powersOf = (term: Term, factor: Linear) => term.brackets.reduce((sum, bracket) =>
    sameLinear(primitive(bracket), factor) ? sum + bracket.power : sum, 0);
  for (const bracket of a.brackets) {
    const first = primitive(bracket);
    const firstPower = Math.min(powersOf(a, first), powersOf(b, first));
    if (firstPower) return { first, firstPower, xPower: Number(a.hasX && b.hasX) };
  }
  return null;
}

function remaining(term: Term, { first, firstPower, xPower }: Shared): Linear | null {
  let remainingPower = firstPower;
  let scalar = term.coefficient;
  const factors: Linear[] = term.hasX && xPower === 0 ? [{ slope: 1, constant: 0 }] : [];
  for (const bracket of term.brackets) {
    const divisor = signedCommon(bracket);
    const reduced = primitive(bracket);
    scalar *= divisor ** bracket.power;
    for (let i = 0; i < bracket.power; i++) {
      if (remainingPower > 0 && sameLinear(reduced, first)) remainingPower--;
      else factors.push(reduced);
    }
  }
  if (factors.length > 1) return null;
  return scaleBy(factors[0] ?? { slope: 0, constant: 1 }, scalar);
}

function factorResult(shared: Shared, remaining: Linear): Factored | null {
  const outer = signedCommon(remaining);
  if (!outer) return null;
  const reduced = primitive(remaining);
  if (reduced.slope === 0) return { ...shared, outer, remainder: null };
  if (reduced.constant === 0) return { ...shared, outer, xPower: shared.xPower + 1, remainder: null };
  if (sameLinear(shared.first, reduced)) return { ...shared, outer, firstPower: shared.firstPower + 1, remainder: null };
  return { ...shared, outer, remainder: reduced };
}

const degree = (xPower: number) => xPower < 2 ? "" : `^${xPower}`;
const signed = (n: number) => n < 0 ? String(n) : `+${n}`;
const xTerm = (coefficient: number) => coefficient === 1 ? "x" : coefficient === -1 ? "-x" : `${coefficient}x`;

function written({ outer, xPower, first, firstPower, remainder }: Factored): string {
  const leading = outer === 1 ? "" : outer === -1 ? "-" : String(outer);
  const letter = xPower ? "x" + degree(xPower) : "";
  const factor = ({ slope, constant }: Linear) => `(${xTerm(slope)}${signed(constant)})`;
  return leading + letter + factor(first) + degree(firstPower) + (remainder ? factor(remainder) : "");
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function factored(expression: string): Answer | null {
  const terms = readSum(expression);
  const shared = terms && sharedFactors(terms);
  if (!terms || !shared) return null;
  const first = remaining(terms[0], shared), second = remaining(terms[1], shared);
  if (!first || !second) return null;
  const result = factorResult(shared, { slope: first.slope + second.slope, constant: first.constant + second.constant });
  const value = result && written(result);
  return value && validExpression(value) ? key(value) : null;
}

const num = (n: number): Notation => ({ kind: "num", text: String(n) });
const signOf = (coefficient: number): Notation => ({ kind: "sign", sign: coefficient < 0 ? "−" : "+" });
const x: Notation = { kind: "var", name: "x" };
const row = (items: Notation[]): Notation => ({ kind: "row", items });

function bracketOf({ slope, constant, power, constantFirst }: Bracket): Notation {
  const letter = [...(Math.abs(slope) === 1 ? [] : [num(Math.abs(slope))]), x];
  const number = num(Math.abs(constant));
  const items = constantFirst
    ? [...(constant < 0 ? [signOf(constant)] : []), number, signOf(slope), ...letter]
    : [...(slope < 0 ? [signOf(slope)] : []), ...letter, signOf(constant), number];
  const base: Notation = { kind: "group", body: row(items) };
  return power === 1 ? base : { kind: "power", base, exponent: num(power) };
}

function notation(terms: readonly Term[]): Notation {
  return row(terms.flatMap(({ coefficient, hasX, brackets }, i) =>
    [...(i > 0 || coefficient < 0 ? [signOf(coefficient)] : []),
      ...(Math.abs(coefficient) === 1 ? [] : [num(Math.abs(coefficient))]),
      ...(hasX ? [x] : []), ...brackets.map(bracketOf)]));
}

function answerFromPaper(expression: string): Answer | null {
  const terms = readSum(expression);
  const shared = terms && sharedFactors(terms);
  if (!terms || !shared || terms.some(term => !remaining(term, shared))) return null;
  const copied = expression.replace(/\(([^()]+)\)\^([23])/g, (_, base: string, power: string) =>
    Array.from({ length: Number(power) }, () => `(${base})`).join("×"))
    .replace(/([0-9x)])(?=[x(])/g, "$1×");
  const points = [0, 1, -1, 2, -2, 3, -3].flatMap(x => {
    const divisor = x ** shared.xPower * (shared.first.slope * x + shared.first.constant) ** shared.firstPower;
    if (divisor === 0) return [];
    const found = valueOf(copied.replaceAll("x", `(${x})`));
    return found?.bottom === BigInt(1) ? [{ x, y: Number(found.top) / divisor }] : [];
  });
  const [a, b] = points;
  if (!a || !b) return null;
  const slope = (a.y - b.y) / (a.x - b.x), constant = a.y - slope * a.x;
  if (!Number.isInteger(slope) || !Number.isInteger(constant) || points.some(({ x, y }) => slope * x + constant !== y)) return null;
  const result = factorResult(shared, { slope, constant });
  const value = result && written(result);
  return value && validExpression(value) ? key(value) : null;
}

export const commonBracket: Shape<Limits, Question> = {
  id: "poly.factor-common-bracket",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "expressions");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.expressions) || raw.expressions.length === 0 || raw.expressions.length > 256) {
      return { ok: false, problem: "expressions must list from 1 to 256 factorable sums" };
    }
    const expressions = new Set<string>();
    for (const expression of raw.expressions as unknown[]) {
      if (typeof expression !== "string" || expressions.has(expression) || !factored(expression)) {
        return { ok: false, problem: "expressions must be distinct sums with a common binomial and a linear or constant quotient" };
      }
      expressions.add(expression);
    }
    return { ok: true, limits: { expressions: [...expressions] } };
  },
  ...smallSpace({
    list: ({ expressions }: Limits) => expressions.map(expression => ({ expression })),
    item: question => ({ question, answer: factored(question.expression)! }),
    width: question => factored(question.expression)!.parts[0].value.length,
    difficulty({ expression }) {
      const terms = readSum(expression)!;
      const brackets = terms.flatMap(term => term.brackets);
      const reverse = brackets.some(bracket => signedCommon(bracket) < 0);
      const collect = terms.some(term => term.brackets.length > 1);
      const extractX = terms.every(term => term.hasX);
      const operations = 4 * Number(reverse) + 2 * Number(collect) + Number(extractX);
      const magnitude = terms.reduce((sum, term) => sum + Math.abs(term.coefficient), 0) +
        brackets.reduce((sum, bracket) => sum + Math.abs(bracket.slope) + Math.abs(bracket.constant), 0);
      return operations * 1000 + magnitude;
    },
  }),
  answer: ({ expression }) => factored(expression)!,
  face: ({ expression }) => expressionFace(notation(readSum(expression)!)),
  workedSteps({ expression }) {
    const terms = readSum(expression)!;
    const shared = sharedFactors(terms)!;
    const remainders = terms.map(term => remaining(term, shared)!);
    const common = shared.firstPower > 1 ? remainders.reduce((value, term) =>
      greatestCommonDivisor(greatestCommonDivisor(value, term.slope), term.constant), 0) : 1;
    const first = written({ ...shared, outer: common, remainder: null });
    const [a, b] = remainders.map(term => scaleBy(term, 1 / common));
    const remainder = ({ slope, constant }: Linear) => slope ? xTerm(slope) + (constant ? signed(constant) : "") : String(constant);
    const reversed = terms.flatMap(term => term.brackets).find(bracket => signedCommon(bracket) < 0);
    const sign = reversed ? [`Reverse the subtraction: ${remainder(reversed)} = -(${remainder(scaleBy(reversed, -1))}).`] : [];
    const value = factored(expression)!.parts[0].value;
    const left = a.slope && a.constant ? `(${remainder(a)})` : remainder(a);
    const right = b.slope && b.constant ? ` + (${remainder(b)})` :
      b.slope < 0 || b.constant < 0 ? ` - ${remainder(scaleBy(b, -1))}` : ` + ${remainder(b)}`;
    const extracted = `${first}(${left}${right})`;
    const steps = [`Take out ${first}: ${extracted}.`];
    if (extracted.replaceAll(" ", "") === value) {
      steps.unshift(`Divide the terms by ${first} to get ${remainder(a)} and ${remainder(b)}.`);
    } else {
      steps.push(`Collect and factor what remains: ${value}.`);
    }
    const sharedPower = common > 1 ? [
      `The largest shared power is ${written({ ...shared, outer: 1, xPower: 0, remainder: null })} and the common number is ${common}.`,
    ] : [];
    return [...sign, ...sharedPower, ...steps, value].map(text => ({ text, marks: [] }));
  },
  steps({ expression }) {
    const value = factored(expression)!.parts[0].value;
    return [{ text: `${expression} = ${value}`, marks: [] }, { text: value, marks: [] }];
  },
  solveAgain(rows) {
    const ink = expressionOf(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const expression = ink.replaceAll("−", "-").replace(/\s+/g, "");
    const answer = answerFromPaper(expression);
    return answer ? { question: { expression }, answer } : null;
  },
};
