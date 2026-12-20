import { greatestCommonDivisor, type Answer, type Notation } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Term { coefficient: number; power: number }
interface Question { expression: string }
interface Limits { expressions: string[] }

function readTerms(expression: string): Term[] | null {
  if (expression.length > 36 || expression.startsWith("+")) return null;
  const tokens = expression.match(/[+-]?[^+-]+/g);
  if (!tokens || tokens.length < 2 || tokens.length > 3 || tokens.join("") !== expression) return null;
  const terms: Term[] = [];
  for (const token of tokens) {
    const term = /^([+-]?)([1-9]\d{0,2})?(x(?:\^([2-8]))?)?$/.exec(token);
    if (!term || (!term[2] && !term[3]) || (term[2] === "1" && term[3])) return null;
    const coefficient = Number((term[1] === "-" ? "-" : "") + (term[2] ?? "1"));
    const power = term[3] ? Number(term[4] ?? 1) : 0;
    if (terms.some(other => other.power === power)) return null;
    terms.push({ coefficient, power });
  }
  return terms;
}

function commonFactor(terms: readonly Term[]): Term {
  return {
    coefficient: terms.reduce((common, term) => greatestCommonDivisor(common, term.coefficient), 0),
    power: Math.min(...terms.map(term => term.power)),
  };
}

const nontrivial = ({ coefficient, power }: Term) => coefficient > 1 || power > 0;
const powerText = (power: number) => power === 0 ? "" : power === 1 ? "x" : `x^${power}`;
const termText = ({ coefficient, power }: Term) =>
  power === 0 ? String(coefficient) : (coefficient === 1 ? "" : coefficient === -1 ? "-" : coefficient) + powerText(power);

function factored(terms: readonly Term[], factor: Term): Answer {
  const parts = terms.map(term => termText({ coefficient: term.coefficient / factor.coefficient, power: term.power - factor.power }));
  const bracket = parts.map((term, index) => index > 0 && !term.startsWith("-") ? "+" + term : term).join("");
  return { parts: [{ name: "answer", kind: "simplified-expression", value: `${termText(factor)}(${bracket})` }] };
}

function answer({ expression }: Question): Answer {
  const terms = readTerms(expression)!;
  return factored(terms, commonFactor(terms));
}

const number = (n: number): Notation => ({ kind: "num", text: String(n) });
function face({ expression }: Question) {
  const x: Notation = { kind: "var", name: "x" };
  const items = readTerms(expression)!.flatMap(({ coefficient, power }, i): Notation[] => {
    const magnitude = Math.abs(coefficient);
    return [
      ...(coefficient < 0 || i > 0 ? [{ kind: "sign" as const, sign: coefficient < 0 ? "−" as const : "+" as const }] : []),
      ...(magnitude === 1 && power > 0 ? [] : [number(magnitude)]),
      ...(power === 0 ? [] : [power === 1 ? x : { kind: "power" as const, base: x, exponent: number(power) }]),
    ];
  });
  return expressionFace({ kind: "row", items });
}

const identity = ({ expression }: Question) =>
  readTerms(expression)!.sort((a, b) => b.power - a.power).map(termText);

export const commonPolynomialFactor: Shape<Limits, Question> = {
  id: "poly.factor-gcf",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "expressions");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.expressions) || !raw.expressions.length || raw.expressions.length > 256) {
      return { ok: false, problem: "expressions must list from 1 to 256 polynomials" };
    }
    const expressions: string[] = [];
    const seen = new Set<string>();
    for (const expression of raw.expressions as unknown[]) {
      const terms = typeof expression === "string" ? readTerms(expression) : null;
      if (typeof expression !== "string" || !terms || !nontrivial(commonFactor(terms))) {
        return { ok: false, problem: "expressions must have two or three unlike terms in x with a common factor" };
      }
      const key = JSON.stringify(identity({ expression }));
      if (seen.has(key)) return { ok: false, problem: "expressions must not repeat when their terms change order" };
      seen.add(key);
      expressions.push(expression);
    }
    return { ok: true, limits: { expressions } };
  },
  ...smallSpace({
    list: ({ expressions }: Limits) => expressions.map(expression => ({ expression })),
    item: question => ({ question, answer: answer(question) }),
    width: question => answer(question).parts[0].value.length,
    difficulty({ expression }) {
      const terms = readTerms(expression)!;
      const factor = commonFactor(terms);
      return 1000 * (terms.length - 2) + 100 * Number(factor.power > 0) +
        10 * Math.min(factor.power, 4) + Math.min(factor.coefficient, 9);
    },
  }),
  identity,
  answer,
  face,
  workedSteps({ expression }) {
    const terms = readTerms(expression)!;
    const factor = commonFactor(terms);
    const common = termText(factor);
    const divisions = terms.map(term => `${termText(term)} ÷ ${common} = ${termText({
      coefficient: term.coefficient / factor.coefficient, power: term.power - factor.power,
    })}`);
    return [`Take out the common factor ${common}.`, ...divisions, answer({ expression }).parts[0].value]
      .map(text => ({ text, marks: [] }));
  },
  steps(question) {
    const value = answer(question).parts[0].value;
    return [{ text: `${question.expression} = ${value}`, marks: [] }, { text: value, marks: [] }];
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const expression = printed.replaceAll("−", "-").replace(/\s+/g, "");
    const token = /([+-])(?:(?:(?:([1-9]\d{0,2}))?x(?:\^([2-8]))?)|([1-9]\d{0,2}))/gy;
    const signed = expression.startsWith("-") ? expression : "+" + expression;
    const terms = new Map<number, number>();
    while (token.lastIndex < signed.length) {
      const match = token.exec(signed);
      if (!match || match[2] === "1" || terms.size === 3) return null;
      const [, sign, scale, exponent, constant] = match;
      const power = constant ? 0 : Number(exponent ?? 1);
      if (terms.has(power)) return null;
      terms.set(power, Number(sign + (constant ?? scale ?? "1")));
    }
    if (terms.size < 2) return null;
    const magnitudes = [...terms.values()].map(Math.abs);
    let coefficient = Math.min(...magnitudes);
    while (magnitudes.some(value => value % coefficient !== 0)) coefficient--;
    let power = 0;
    while (![...terms.keys()].some(degree => degree === power)) power++;
    if (coefficient === 1 && power === 0) return null;
    const written = (n: number, p: number) => {
      if (p === 0) return String(n);
      const sign = n < 0 ? "-" : "";
      return `${sign}${Math.abs(n) === 1 ? "" : Math.abs(n)}x${p === 1 ? "" : `^${p}`}`;
    };
    const bracket = [...terms].map(([degree, value], i) =>
      (value > 0 && i > 0 ? "+" : "") + written(value / coefficient, degree - power)).join("");
    const value = `${written(coefficient, power)}(${bracket})`;
    return { question: { expression }, answer: { parts: [{ name: "answer", kind: "simplified-expression", value }] } };
  },
};
