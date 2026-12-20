import type { Answer, Step } from "../contract";
import { pick } from "../hash";
import { add, divide, expressionFace, fraction, multiply, simplestText, subtract, type Fraction } from "./fraction";
import { expressionOf, simplestOf, valueOf } from "./fraction-read";
import { evaluateExpression, rationalLiteralPattern } from "./rational-expression";
import { isRecord, readRange, type Item, type Range, type Shape } from "./shape";

const SLOT = /[a-h]/g;
const BOUNDS = { min: 1, max: 99 };
const MAX_CANDIDATES = 4096;
const OPERATORS = {
  "+": { precedence: 1, apply: add },
  "-": { precedence: 1, apply: subtract },
  "×": { precedence: 2, apply: multiply },
  "÷": { precedence: 2, apply: divide },
};
const operation = (text: string): keyof typeof OPERATORS | null =>
  text === "+" || text === "-" || text === "×" || text === "÷" ? text : null;
const TOKEN = /[1-9]\d? [1-9]\d?\/[1-9]\d?|[1-9]\d?\/[1-9]\d?|(?:0|[1-9]\d?)(?:\.\d{1,2})?| [-+×÷] |(?:[-()]|\^[23])/gy;

const STORY_TOKEN = new RegExp(rationalLiteralPattern + "| [-+×÷] |[-()]", "gy");

type Term =
  | { kind: "number"; value: Fraction }
  | { kind: "opposite"; child: Term }
  | { kind: "power"; base: Term; exponent: 2 | 3 }
  | { kind: "operation"; left: Term; sign: keyof typeof OPERATORS; right: Term };
interface Question { expression: string }
interface Form { pattern: string; ranges: Record<string, Range> }
interface Limits { forms: Form[]; result: "whole" | "rational" }

function numberValue(text: string): Fraction | null {
  const rational = /^(?:([1-9]\d?) )?([1-9]\d?)\/([1-9]\d?)$/.exec(text);
  if (rational) {
    const [, whole, numerator, denominator] = rational;
    if (Number(numerator) >= Number(denominator)) return null;
    return fraction(Number(whole ?? 0) * Number(denominator) + Number(numerator), Number(denominator));
  }
  if (!/^\d/.test(text)) return null;
  const [whole, decimals = ""] = text.split(".");
  return fraction(Number(whole + decimals), 10 ** decimals.length);
}

function parse(expression: string, storyOperands = false): Term | null {
  if (expression.length > (storyOperands ? 100 : 72) || !/ [-+×÷] |\^[23]|\)\(/.test(expression)) return null;
  const tokens = [...expression.matchAll(storyOperands ? STORY_TOKEN : TOKEN)].map(([text]) => text);
  if (tokens.join("") !== expression || tokens.length > 28) return null;
  let at = 0;
  function atom(): Term | null {
    const token = tokens[at++];
    if (token === undefined) return null;
    if (token === "-") {
      const child = atom();
      return child && { kind: "opposite", child };
    }
    let base: Term;
    if (token === "(") {
      const inside = term(1);
      if (!inside || tokens[at++] !== ")") return null;
      base = inside;
    } else {
      const value = storyOperands && /^\d/.test(token) ? evaluateExpression(token) : numberValue(token);
      if (!value) return null;
      base = { kind: "number", value };
    }
    const power = tokens[at];
    if (power !== "^2" && power !== "^3") return base;
    at++;
    return { kind: "power", base, exponent: power === "^2" ? 2 : 3 };
  }
  function term(precedence: number): Term | null {
    let left = atom();
    while (left && at < tokens.length) {
      const adjacent = tokens[at - 1] === ")" && tokens[at] === "(";
      const sign = adjacent ? "×" : tokens[at].startsWith(" ") ? operation(tokens[at].trim()) : null;
      if (!sign || OPERATORS[sign].precedence < precedence) break;
      if (!adjacent) at++;
      const right = term(OPERATORS[sign].precedence + 1);
      left = right && { kind: "operation", left, sign, right };
    }
    return left;
  }
  const tree = term(1);
  return at === tokens.length ? tree : null;
}

const format = ({ top, bottom }: Fraction): string => (top < 0 ? "-" : "") + simplestText({ top: Math.abs(top), bottom });
const wrapped = (value: Fraction): string => value.top < 0 ? `(${format(value)})` : format(value);
const line = (text: string): Step => ({ text, marks: [] });
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "fraction", value }] });

function work(term: Term, steps?: Step[]): Fraction {
  if (term.kind === "number") return term.value;
  if (term.kind === "opposite") {
    const value = work(term.child, steps);
    return { top: -value.top, bottom: value.bottom };
  }
  if (term.kind === "power") {
    const base = work(term.base, steps);
    const top = base.top ** term.exponent;
    const bottom = base.bottom ** term.exponent;
    if (!Number.isSafeInteger(top) || !Number.isSafeInteger(bottom)) throw new Error("the fraction arithmetic left the safe whole numbers");
    const result = fraction(top, bottom);
    steps?.push(line(`${Array.from({ length: term.exponent }, () => wrapped(base)).join(" × ")} = ${format(result)}`));
    return result;
  }
  const left = work(term.left, steps);
  const right = work(term.right, steps);
  if ((term.sign === "+" || term.sign === "-") &&
      (!Number.isSafeInteger(left.top * right.bottom) || !Number.isSafeInteger(right.top * left.bottom))) {
    throw new Error("the fraction arithmetic left the safe whole numbers");
  }
  const result = OPERATORS[term.sign].apply(left, right);
  steps?.push(line(`${wrapped(left)} ${term.sign} ${wrapped(right)} = ${format(result)}`));
  return result;
}

export function exceedsCubeBase(expression: string, maximum: number): boolean {
  const tree = parse(expression);
  function exceeds(term: Term): boolean {
    if (term.kind === "opposite") return exceeds(term.child);
    if (term.kind === "operation") return exceeds(term.left) || exceeds(term.right);
    if (term.kind !== "power") return false;
    if (term.exponent === 3) {
      const base = work(term.base);
      if (Math.abs(base.top) > maximum * base.bottom) return true;
    }
    return exceeds(term.base);
  }
  return tree !== null && exceeds(tree);
}

export function evaluateSignedExpression(expression: string, steps?: Step[], storyOperands = false): Fraction | null {
  const tree = parse(expression, storyOperands);
  if (!tree) return null;
  try {
    return work(tree, steps);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("the fraction arithmetic left") && error.message !== "a fraction has no bottom of 0") throw error;
    return null;
  }
}

function item(question: Question): Item<Question> {
  const result = evaluateSignedExpression(question.expression);
  if (!result) throw new Error("invalid signed expression");
  return { question, answer: key(format(result)) };
}

function candidatesOf({ pattern, ranges }: Form, result: Limits["result"]): Item<Question>[] {
  const slots = Object.keys(ranges);
  const values = new Map<string, number>();
  const found: Item<Question>[] = [];
  function visit(at: number) {
    if (at === slots.length) {
      const expression = pattern.replace(SLOT, letter => String(values.get(letter)));
      const value = evaluateSignedExpression(expression);
      if (value && (result === "rational" || value.bottom === 1)) found.push({ question: { expression }, answer: key(format(value)) });
      return;
    }
    const letter = slots[at];
    const { min, max } = ranges[letter];
    for (let n = min; n <= max; n++) {
      values.set(letter, n);
      visit(at + 1);
    }
  }
  visit(0);
  return found;
}

function candidates({ forms, result }: Limits): Item<Question>[] {
  const unique = new Map<string, Item<Question>>();
  for (const form of forms) {
    for (const next of candidatesOf(form, result)) unique.set(next.question.expression, next);
  }
  return [...unique.values()];
}

function readForm(raw: unknown): { form: Form; count: number } | string {
  if (!isRecord(raw) || Object.keys(raw).length !== 2) return "each form must have a pattern and ranges";
  const { pattern, ranges } = raw;
  if (typeof pattern !== "string" || pattern.length > 56 || !/^(?:[a-h0 .\/()+×÷-]|\^[23])+$/.test(pattern)) {
    return "the pattern must be a signed expression using letters a to h for numbers";
  }
  const slots = [...new Set(pattern.match(SLOT))].sort();
  if (slots.length === 0 || !isRecord(ranges) || Object.keys(ranges).length !== slots.length) {
    return "ranges must give one range per letter in the pattern";
  }
  if (/[a-h0][a-h0]/.test(pattern)) return "the pattern must separate its numbers";
  const read: Record<string, Range> = {};
  let count = 1;
  for (const slot of slots) {
    const range = readRange(ranges, slot, BOUNDS);
    if (typeof range === "string") return range;
    read[slot] = range;
    count *= range.max - range.min + 1;
  }
  return { form: { pattern, ranges: read }, count };
}

function readLimits(raw: unknown): ReturnType<Shape<Limits, Question>["readLimits"]> {
  if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
  const extra = Object.keys(raw).find(name => name !== "forms" && name !== "result");
  if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
  const { forms, result } = raw;
  if (!Array.isArray(forms) || forms.length === 0 || forms.length > 8) {
    return { ok: false, problem: "forms must be a list of 1 to 8 expression forms" };
  }
  if (result !== "whole" && result !== "rational") return { ok: false, problem: 'result must be "whole" or "rational"' };
  const limits: Limits = { forms: [], result };
  let count = 0;
  for (const rawForm of forms) {
    const form = readForm(rawForm);
    if (typeof form === "string") return { ok: false, problem: `forms: ${form}` };
    count += form.count;
    if (count > MAX_CANDIDATES) return { ok: false, problem: `forms allow more than ${MAX_CANDIDATES} combinations` };
    limits.forms.push(form.form);
  }
  return candidates(limits).length ? { ok: true, limits } : { ok: false, problem: "no question meets these limits" };
}

function difficulty({ expression }: Question): number {
  return (expression.match(/[+×÷^/()-]/g)?.length ?? 0) * 100 + expression.length;
}

export const signedExpression: Shape<Limits, Question> = {
  id: "int.expression", version: 2, answerKind: "fraction",
  readLimits,
  answer: question => item(question).answer,
  generate(limits, seed) {
    const all = candidates(limits);
    return all[pick(seed, all.length)];
  },
  space(limits) {
    const all = candidates(limits);
    return { count: all.length, at: index => all[index] };
  },
  count: limits => candidates(limits).length,
  difficulty,
  difficultyRange(limits) {
    const scores = candidates(limits).map(({ question }) => difficulty(question));
    return { easiest: Math.min(...scores), hardest: Math.max(...scores) };
  },
  worstCase(limits) {
    const width = ({ question, answer }: Item<Question>) => Math.max(question.expression.length, answer.parts[0].value.length);
    return candidates(limits).reduce((widest, next) => width(next) > width(widest) ? next : widest);
  },
  face: ({ expression }) => expressionFace(expression),
  solveAgain(rows) {
    const expression = expressionOf(rows);
    if (!expression || !parse(expression)) return null;
    const value = valueOf(expression, true);
    if (!value || !Number.isSafeInteger(Number(value.top)) || !Number.isSafeInteger(Number(value.bottom))) return null;
    const sign = value.top < BigInt(0) ? "-" : "";
    const magnitude = simplestOf({ top: value.top < BigInt(0) ? -value.top : value.top, bottom: value.bottom });
    return magnitude === null ? null : { question: { expression }, answer: key(sign + magnitude) };
  },
  steps({ expression }) {
    const steps: Step[] = [];
    const value = evaluateSignedExpression(expression, steps);
    if (!value) throw new Error("invalid signed expression");
    const answer = format(value);
    const calculation = `${expression} = ${answer}`;
    if (steps.at(-1)?.text !== calculation) steps.push(line(calculation));
    return [...steps, line(answer)];
  },
};
