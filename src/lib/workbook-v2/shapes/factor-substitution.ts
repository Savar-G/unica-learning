import { greatestCommonDivisor, type Answer, type Notation } from "../contract";
import { validExpression } from "../polynomial-answer";
import { expressionFace } from "./fraction";
import { expressionOf, isSame, valueOf } from "./fraction-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Term { coefficient: number; letter: string; power: number }
interface Form { inside: [Term, Term]; middle: Term | null; last: Term; letter: string }
interface Question { expression: string }
interface Limits { expressions: string[] }
interface Primitive { coefficient: number; outside: string; polynomial: string | null }

const digits = "[1-9][0-9]{0,3}";
const literal = `(?:(?:${digits})?[a-z](?:\\^2)?|${digits})`;
const squareForm = new RegExp(`^\\(([^()]+)\\)\\^2(?:([+-](?:${literal})?)\\(([^()]+)\\))?([+-]${literal})$`);
const twoTerms = new RegExp(`^(-?${literal})([+-]${literal})$`);

function term(text: string): Term | null {
  const found = /^([+-]?)([1-9][0-9]{0,3})?([a-z])?(\^2)?$/.exec(text);
  if (!found) return null;
  const [, sign, magnitude, letter = "", square] = found;
  if ((magnitude === "1" && letter) || (!letter && square)) return null;
  return { coefficient: Number((sign === "-" ? "-" : "") + (magnitude ?? "1")), letter, power: letter ? square ? 2 : 1 : 0 };
}

function readForm(expression: string): Form | null {
  if (expression.length > 62) return null;
  const found = squareForm.exec(expression);
  if (!found) return null;
  const [, group, middle, repeated, last] = found;
  if (repeated !== undefined && group !== repeated) return null;
  const linear = twoTerms.exec(group);
  if (!linear) return null;
  const first = term(linear[1]), second = term(linear[2]), tail = term(last);
  const coefficient = middle ? term(middle) : null;
  if (!first || !second || !tail || (middle && !coefficient) || first.power > 1 || second.power > 1 ||
      first.letter === second.letter || Math.max(Math.abs(first.coefficient), Math.abs(second.coefficient)) > 24) return null;
  const letter = coefficient?.letter ?? tail.letter;
  if ((letter && ![first.letter, second.letter].includes(letter)) ||
      (coefficient && (coefficient.letter !== tail.letter || coefficient.power > 1)) ||
      tail.power !== (letter ? 2 : 0)) return null;
  return { inside: [first, second], middle: coefficient, last: tail, letter };
}

const LIMIT = 36;
function factorOffsets({ middle, last }: Form): [number, number] | null {
  const b = middle?.coefficient ?? 0, c = last.coefficient;
  for (let first = -LIMIT; first <= LIMIT; first++) {
    const second = b - first;
    if (first <= second && second <= LIMIT && first * second === c) return [first, second];
  }
  return null;
}

function renderedTerm([letter, coefficient]: [string, number], first: boolean): string {
  const sign = coefficient < 0 ? "-" : first ? "" : "+";
  const magnitude = Math.abs(coefficient);
  return sign + (letter && magnitude === 1 ? "" : magnitude) + letter;
}

function backSubstitutionTerms({ inside, letter }: Form, offset: number): [string, number][] {
  const terms = new Map(inside.map(({ letter, coefficient }) => [letter, coefficient]));
  terms.set(letter, (terms.get(letter) ?? 0) + offset);
  return [...terms].filter(([, coefficient]) => coefficient !== 0)
    .sort(([a], [b]) => a === "" ? 1 : b === "" ? -1 : a < b ? -1 : 1);
}

function putBack(form: Form, offset: number): Primitive | null {
  const ordered = backSubstitutionTerms(form, offset);
  if (ordered.length === 0) return null;
  if (ordered.length === 1) return { coefficient: ordered[0][1], outside: ordered[0][0], polynomial: null };
  const common = Math.sign(ordered[0][1]) * ordered.reduce((gcd, [, coefficient]) => greatestCommonDivisor(gcd, coefficient), 0);
  const polynomial = ordered.map(([letter, coefficient], i) => renderedTerm([letter, coefficient / common], i === 0)).join("");
  return { coefficient: common, outside: "", polynomial };
}

function productOf(form: Form, offsets: readonly [number, number]): string | null {
  const a = putBack(form, offsets[0]), b = putBack(form, offsets[1]);
  if (!a || !b) return null;
  const scalar = a.coefficient * b.coefficient;
  const coefficient = scalar === 1 ? "" : scalar === -1 ? "-" : String(scalar);
  const outside = a.outside && a.outside === b.outside ? `${a.outside}^2` : [...a.outside + b.outside].sort().join("");
  const groups = [a.polynomial, b.polynomial].flatMap(polynomial => polynomial === null ? [] : [polynomial]);
  if (groups.length === 0) return null;
  const factors = groups.length === 2 && groups[0] === groups[1] ? `(${groups[0]})^2` : groups.map(group => `(${group})`).join("");
  const value = coefficient + outside + factors;
  return validExpression(value) ? value : null;
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function answerOf(expression: string): Answer | null {
  const form = readForm(expression);
  const offsets = form && factorOffsets(form);
  const value = form && offsets && productOf(form, offsets);
  return value ? key(value) : null;
}

const num = (n: number): Notation => ({ kind: "num", text: String(n) });
const row = (items: Notation[]): Notation => ({ kind: "row", items });
const powerOf = (base: Notation): Notation => ({ kind: "power", base, exponent: num(2) });

function drawTerm({ coefficient, letter, power }: Term, first: boolean, product = false): Notation[] {
  const magnitude = Math.abs(coefficient);
  const variable: Notation = { kind: "var", name: letter };
  return [
    ...(!first || coefficient < 0 ? [{ kind: "sign" as const, sign: coefficient < 0 ? "−" as const : "+" as const }] : []),
    ...(magnitude === 1 && (letter || product) ? [] : [num(magnitude)]),
    ...(letter ? [power === 2 ? powerOf(variable) : variable] : []),
  ];
}

function drawForm({ inside, middle, last }: Form): Notation {
  const group: Notation = { kind: "group", body: row([...drawTerm(inside[0], true), ...drawTerm(inside[1], false)]) };
  return row([powerOf(group), ...(middle ? [...drawTerm(middle, false, true), group] : []), ...drawTerm(last, false)]);
}

const arithmetic = (text: string) => text.replace(/\(([^()]+)\)\^2/g, "($1)×($1)")
  .replace(/([a-z])\^2/g, "$1×$1").replace(/([0-9a-z)])(?=[a-z(])/g, "$1×");

function readAnswer(expression: string): Answer | null {
  const form = readForm(expression);
  if (!form) return null;
  const b = form.middle?.coefficient ?? 0, c = form.last.coefficient;
  const root = Math.sqrt(b * b - 4 * c);
  if (!Number.isInteger(root)) return null;
  const a = (b - root) / 2, other = (b + root) / 2;
  if (!Number.isInteger(a) || Math.max(Math.abs(a), Math.abs(other)) > LIMIT) return null;
  const value = productOf(form, [a, other]);
  if (!value) return null;
  const [left, right] = [expression, value].map(arithmetic);
  const letters = [...new Set(expression.match(/[a-z]/g))].sort();
  for (const x of [-1, 0, 1]) for (const y of letters.length === 2 ? [-1, 0, 1] : [0]) {
    const substitute = (text: string) => valueOf(text.replace(/[a-z]/g, letter => `(${letter === letters[0] ? x : y})`));
    const before = substitute(left), after = substitute(right);
    if (!before || !after || !isSame(before, after)) return null;
  }
  return key(value);
}

export const factorSubstitution: Shape<Limits, Question> = {
  id: "poly.factor-substitution",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "expressions");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.expressions) || raw.expressions.length === 0 || raw.expressions.length > 256) {
      return { ok: false, problem: "expressions must list from 1 to 256 factorable quadratics" };
    }
    const expressions = new Set<string>();
    for (const expression of raw.expressions as unknown[]) {
      if (typeof expression !== "string" || expressions.has(expression) || !answerOf(expression)) {
        return { ok: false, problem: "expressions must be distinct factorable quadratics in a repeated linear bracket" };
      }
      expressions.add(expression);
    }
    return { ok: true, limits: { expressions: [...expressions] } };
  },
  ...smallSpace({
    list: ({ expressions }: Limits) => expressions.map(expression => ({ expression })),
    item: question => ({ question, answer: answerOf(question.expression)! }),
    width: question => answerOf(question.expression)!.parts[0].value.length,
    difficulty({ expression }) {
      const form = readForm(expression)!;
      const [a, b] = factorOffsets(form)!;
      const [first, second] = form.inside;
      const offsetSearch = !form.middle ? 2 : a === b ? 0 : 10;
      const extractsContent = [a, b].some(offset => {
        const factor = putBack(form, offset);
        return factor && (Math.abs(factor.coefficient) > 1 || Boolean(factor.outside));
      });
      const transforms = offsetSearch + 2 * Number(Boolean(form.letter)) + 3 * Number(extractsContent) +
        Number(first.coefficient !== 1) + Number(second.coefficient < 0);
      return transforms * 100 + Math.abs(a) + Math.abs(b) + Math.abs(second.coefficient);
    },
  }),
  answer: ({ expression }) => answerOf(expression)!,
  face: ({ expression }) => expressionFace(drawForm(readForm(expression)!)),
  workedSteps({ expression }) {
    const form = readForm(expression)!;
    const offsets = factorOffsets(form)!;
    const group = form.inside.map(({ letter, coefficient }, i) => renderedTerm([letter, coefficient], i === 0)).join("");
    const [a, b] = offsets.map(offset => renderedTerm([form.letter, offset], false));
    const coefficient = form.middle?.coefficient ?? 0;
    const middle = coefficient === 0 ? "" : `${coefficient < 0 ? "-" : "+"}${Math.abs(coefficient) === 1 ? "" : Math.abs(coefficient)}${form.middle!.letter}u`;
    const last = renderedTerm([form.last.letter, form.last.coefficient], false) + (form.letter ? "^2" : "");
    const value = answerOf(expression)!.parts[0].value;
    const substituted = offsets.map(offset => putBack(form, offset)!);
    const common = substituted.find(factor => factor.polynomial !== null && Math.abs(factor.coefficient) > 1);
    const raw = offsets.map(offset => backSubstitutionTerms(form, offset)
      .map((term, i) => renderedTerm(term, i === 0)).join(""));
    return [
      `Let u = ${group}: u^2${middle}${last}.`,
      `Factor in u: ${a === b ? `(u${a})^2` : `(u${a})(u${b})`}.`,
      `Put ${group} back for u: ${common ? raw.map(factor => `(${factor})`).join("") : value}.`,
      ...(common ? [`Take out the common factor ${Math.abs(common.coefficient)}: ${value}.`] : []),
      value,
    ].map(text => ({ text, marks: [] }));
  },
  steps({ expression }) {
    const value = answerOf(expression)!.parts[0].value;
    return [{ text: `${expression} = ${value}`, marks: [] }, { text: value, marks: [] }];
  },
  solveAgain(rows) {
    const ink = expressionOf(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const expression = ink.replaceAll("−", "-").replace(/\s+/g, "");
    const answer = readAnswer(expression);
    return answer ? { question: { expression }, answer } : null;
  },
};
