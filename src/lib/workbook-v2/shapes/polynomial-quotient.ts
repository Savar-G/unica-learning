import type { Answer, Notation } from "../contract";
import { expressionFace, fraction, type Fraction } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { monomialNotation, readMonomial, writtenMonomial, type Monomial, type Powers } from "./monomial";
import { readLimitFields, readLimitsThat, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { quotients: string[] }
interface Question { quotient: string }
interface Quotient { terms: Monomial[]; divisor: Monomial; denominator: string; numerator: string }
interface Term { coefficient: Fraction; powers: Powers }

const variableKey = (powers: Powers) => writtenMonomial({ coefficient: 1, powers });
const alphabetical = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const ordered = (powers: Powers): Powers => [...powers].sort(([a], [b]) => alphabetical(a, b));

function readQuotient(text: string): Quotient | null {
  const found = /^\(([^()]+)\)\/\(([^()]+)\)$/.exec(text);
  if (!found || text.length > 64) return null;
  const [, numerator, denominator] = found;
  const divisor = readMonomial(denominator);
  if (!divisor || Math.abs(divisor.coefficient) > 9) return null;
  const pieces = numerator.match(/[+-]?[^+-]+/g);
  if (!pieces || pieces.join("") !== numerator || pieces.length < 2 || pieces.length > 4 || numerator.startsWith("+")) return null;

  const terms: Monomial[] = [];
  const seen = new Set<string>();
  for (const text of pieces) {
    const term = readMonomial(text.replace(/^\+/, ""));
    if (!term) return null;
    const key = variableKey(ordered(term.powers));
    if (seen.has(key)) return null;
    const powers = new Map(term.powers);
    if (divisor.powers.some(([letter, exponent]) => (powers.get(letter) ?? 0) < exponent)) return null;
    terms.push(term);
    seen.add(key);
  }
  return { terms, divisor, denominator, numerator };
}

function subtract(terms: Powers, divisor: Powers): Powers {
  const removed = new Map(divisor);
  return ordered(terms).flatMap(([letter, power]) => {
    const remaining = power - (removed.get(letter) ?? 0);
    return remaining ? [[letter, remaining] as const] : [];
  });
}
const divided = ({ terms, divisor }: Quotient): Term[] => terms.map(term => ({
  coefficient: fraction(term.coefficient, divisor.coefficient),
  powers: subtract(term.powers, divisor.powers),
}));

function textOf(terms: readonly Term[]) {
  const degree = (powers: Powers) => powers.reduce((total, [, exponent]) => total + exponent, 0);
  return [...terms].sort((a, b) => degree(b.powers) - degree(a.powers) || alphabetical(variableKey(a.powers), variableKey(b.powers)))
    .map(({ coefficient: { top, bottom }, powers }, index) => {
      const sign = top < 0 ? "-" : index > 0 ? "+" : "";
      const digits = Math.abs(top) === 1 && bottom === 1 && powers.length ? "" : String(Math.abs(top));
      return sign + digits + (bottom === 1 ? "" : "/" + bottom) +
        (powers.length ? variableKey(powers) : "");
    }).join("");
}

function at(text: string, doubled?: string) {
  return text.replace(/([a-z])(?:\^([2-8]))?/g, (_, letter: string, exponent: string | undefined) =>
    "×" + (letter === doubled ? 2 ** Number(exponent ?? 1) : 1)).replace(/^(-?)×/, (_, sign: string) => sign + "1×");
}

/** Recover each exponent independently from the value at 1 and after doubling that variable. */
function printedTerms({ numerator, denominator }: Quotient): Term[] | null {
  const pieces = numerator.match(/[+-]?[^+-]+/g) ?? [];
  const terms: Term[] = [];
  for (const piece of pieces) {
    const term = piece.replace(/^\+/, "");
    const valueAt = (letter?: string) => valueOf(`(${at(term, letter)})÷(${at(denominator, letter)})`, true);
    const value = valueAt();
    if (!value) return null;
    const powers: [string, number][] = [];
    for (const letter of [...new Set(term.match(/[a-z]/g))].sort()) {
      const doubled = valueAt(letter);
      if (!doubled) return null;
      const ratio = Number(doubled.top * value.bottom) / Number(value.top * doubled.bottom);
      const power = Math.log2(ratio);
      if (!Number.isInteger(power) || power < 0 || power > 8) return null;
      if (power > 0) powers.push([letter, power]);
    }
    terms.push({ coefficient: fraction(Number(value.top), Number(value.bottom)), powers });
  }
  return terms;
}

function shapeOf(quotient: string): Quotient {
  const result = readQuotient(quotient);
  if (!result) throw new Error("Invalid polynomial quotient");
  return result;
}
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const answer = ({ quotient }: Question) => key(textOf(divided(shapeOf(quotient))));
const normalize = (text: string) => text.replaceAll("⁄", "/").replace(/[−–]/g, "-").replace(/\s+/g, "");

function face({ quotient }: Question) {
  const { terms, divisor } = shapeOf(quotient);
  const items = terms.flatMap((term, index): Notation[] => [
    ...(term.coefficient < 0 || index > 0
      ? [{ kind: "sign", sign: term.coefficient < 0 ? "−" : "+" } satisfies Notation]
      : []),
    monomialNotation({ ...term, coefficient: Math.abs(term.coefficient) }),
  ]);
  return expressionFace({ kind: "frac", form: "stacked", num: { kind: "row", items }, den: monomialNotation(divisor) });
}

export const polynomialQuotient: Shape<Limits, Question> = {
  id: "poly.divide-monomial",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    const fields = readLimitFields(raw, {}, {}, {}, {
      quotients(row) {
        const list = row.quotients;
        if (!Array.isArray(list) || list.length < 1 || list.length > 100) return { problem: "quotients must contain 1 to 100 questions" };
        for (const [index, text] of list.entries()) {
          if (typeof text !== "string" || !readQuotient(text) || (index && list[index - 1] >= text)) {
            return { problem: "quotients must be sorted, unique, and cancel every divisor variable in every term" };
          }
        }
        return { value: [...list] };
      },
    });
    return readLimitsThat<Limits>(fields, limits => limits.quotients.length);
  },
  ...smallSpace({
    list: (limits: Limits) => limits.quotients.map(quotient => ({ quotient })),
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ quotient }) => {
      const result = shapeOf(quotient);
      return result.terms.length * 20 + divided(result).filter(term => term.coefficient.bottom > 1).length * 4 +
        result.divisor.powers.reduce((sum, [, power]) => sum + power, 0);
    },
    width: q => Math.max(q.quotient.length, answer(q).parts[0].value.length),
  }),
  answer,
  face,
  solveAgain(rows) {
    const print = expressionOf(rows);
    if (!print || /\d\s+\d/.test(print)) return null;
    const compact = normalize(print);
    const found = /^\(([^()]+)\)\/(?:\(([^()]+)\)|([a-z]))$/.exec(compact);
    if (!found) return null;
    const quotient = `(${found[1]})/(${found[2] ?? found[3]})`;
    const form = readQuotient(quotient);
    const terms = form && printedTerms(form);
    return terms ? { question: { quotient }, answer: key(textOf(terms)) } : null;
  },
  steps({ quotient }) {
    const result = shapeOf(quotient);
    const terms = divided(result);
    return [
      ...result.terms.map((term, i) => `${writtenMonomial(term)} ÷ (${result.denominator}) = ${textOf([terms[i]])}`),
      textOf(terms),
    ].map(text => ({ text, marks: [] }));
  },
};
