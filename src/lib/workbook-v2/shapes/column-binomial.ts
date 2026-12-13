import type { Answer, ColumnFace } from "../contract";
import { collectedFromPrint } from "./collect-expression-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Question { expression: string }
interface Limits { expressions: string[] }
interface Brackets { top: string; bottom: string; sign: string; a: number; b: number; c: number; d: number }

const inner = String.raw`(-?(?:[2-9]|1[0-2])?)x([+-](?:[1-9]|1[0-2]))`;
const full = new RegExp(String.raw`^\(${inner}\)([+-])\(${inner}\)$`);
const coefficient = (prefix: string) => prefix === "-" ? -1 : Number(prefix || 1);

function formOf(expression: string): Brackets | null {
  const found = full.exec(expression);
  if (!found) return null;
  const [, a, b, sign, c, d] = found;
  if (b.length !== d.length) return null;
  return { top: `(${a}x${b})`, bottom: `(${c}x${d})`, sign, a: coefficient(a), b: Number(b), c: coefficient(c), d: Number(d) };
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const written = (a: number, b: number) => a === 0 ? String(b) :
  (a === 1 ? "" : a === -1 ? "-" : String(a)) + "x" + (b === 0 ? "" : b > 0 ? `+${b}` : String(b));

function answer({ expression }: Question): Answer {
  const { a, b, c, d, sign } = formOf(expression)!;
  const polarity = sign === "+" ? 1 : -1;
  return key(written(a + polarity * c, b + polarity * d));
}

export const columnBinomial: Shape<Limits, Question> = {
  id: "alg.column-binomial",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const unknown = Object.keys(raw).find(field => field !== "expressions");
    if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    if (!Array.isArray(raw.expressions) ||
        raw.expressions.length < 1 || raw.expressions.length > 100) {
      return { ok: false, problem: "expressions must list 1 to 100 sums or differences of brackets" };
    }
    const expressions = new Set<string>();
    for (const expression of raw.expressions) {
      if (typeof expression !== "string" || !formOf(expression) || expressions.has(expression)) {
        return { ok: false, problem: "expressions: use distinct binomial pairs with aligned variable and constant places" };
      }
      expressions.add(expression);
    }
    return { ok: true, limits: { expressions: [...expressions] } };
  },
  ...smallSpace<Limits, Question>({
    list: ({ expressions }) => expressions.map(expression => ({ expression })),
    item: question => ({ question, answer: answer(question) }),
    width: ({ expression }) => expression.length,
    difficulty: ({ expression }) => expression.length + (formOf(expression)!.sign === "-" ? 100 : 0),
  }),
  answer,
  face({ expression }): ColumnFace {
    const { top, bottom, sign } = formOf(expression)!;
    return { kind: "column", top, bottom, sign };
  },
  solveAgain(rows) {
    const [top, bottom] = rows;
    if (rows.length !== 2 || !top || !bottom) return null;
    const expression = (top + bottom).replaceAll("−", "-");
    if (!formOf(expression)) return null;
    const value = collectedFromPrint(expression);
    return value !== null ? { question: { expression }, answer: key(value) } : null;
  },
  steps(question) {
    const { a, b, c, d, sign } = formOf(question.expression)!;
    const multiplier = sign === "+" ? 1 : -1;
    const lines = [`${a} ${sign} (${c}) = ${a + multiplier * c}`, `${b} ${sign} (${d}) = ${b + multiplier * d}`, answer(question).parts[0].value];
    return lines.map(text => ({ text, marks: [] }));
  },
};
