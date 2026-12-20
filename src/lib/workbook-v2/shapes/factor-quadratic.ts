import { greatestCommonDivisor, type Answer, type Notation } from "../contract";
import { validExpression } from "../polynomial-answer";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Term { coefficient: number; letters: string }
interface Quadratic {
  a: number;
  b: number;
  c: number;
  scalar: number;
  common: string;
  x: string;
  y: string;
  terms: Term[];
}
interface Question { polynomial: string }
interface Limits { polynomials: string[] }
interface Linear { leading: number; tail: number }

function monomials(text: string): Term[] | null {
  if (text.length > 46) return null;
  const token = /([+-]?)([1-9][0-9]{0,2})?((?:[a-z](?:\^[23])?)*)/gy;
  const terms: Term[] = [];
  const seen = new Set<string>();
  while (token.lastIndex < text.length) {
    const position = token.lastIndex;
    const matched = token.exec(text);
    if (!matched) return null;
    const [, sign, digits, written] = matched;
    if ((!digits && !written) || (digits === "1" && written) ||
        (position > 0 ? !sign : sign === "+")) return null;
    const variables = written.match(/[a-z]/g) ?? [];
    if (new Set(variables).size !== variables.length) return null;
    const letters = written.replace(/([a-z])\^([23])/g, (_, letter, power) => letter.repeat(Number(power)));
    if (letters.length > 3) return null;
    const index = [...letters].sort().join("");
    if (seen.has(index)) return null;
    seen.add(index);
    terms.push({ coefficient: (sign === "-" ? -1 : 1) * Number(digits ?? 1), letters });
  }
  return terms.length >= 2 && terms.length <= 3 ? terms : null;
}

function readQuadratic(text: string): Quadratic | null {
  const terms = monomials(text);
  if (!terms) return null;
  let remainders = terms.map(({ letters }) => letters);
  const shared: string[] = [];
  for (const letter of terms[0].letters) {
    if (!remainders.every(part => part.includes(letter))) continue;
    shared.push(letter);
    remainders = remainders.map(part => part.replace(letter, ""));
  }
  const [x, y = "", ...extra] = [...new Set(remainders.join(""))].sort();
  if (!x || extra.length > 0) return null;
  const names = [x + x, x + y, y + y];
  const coefficients = new Map(remainders.map((letters, i) => [[...letters].sort().join(""), terms[i].coefficient]));
  if ([...coefficients.keys()].some(name => !names.includes(name))) return null;
  const a = coefficients.get(names[0]), b = coefficients.get(names[1]) ?? 0, c = coefficients.get(names[2]);
  if (!a || !c) return null;
  const scalar = Math.sign(a) * greatestCommonDivisor(a, greatestCommonDivisor(b, c));
  return { a: a / scalar, b: b / scalar, c: c / scalar, scalar, common: shared.sort().join(""), x, y, terms };
}

function positiveDivisors(value: number): number[] {
  const result: number[] = [];
  for (let factor = 1; factor * factor <= value; factor++) {
    if (value % factor !== 0) continue;
    result.push(factor);
    if (factor * factor !== value) result.push(value / factor);
  }
  return result;
}

function integerFactors({ a, b, c }: Quadratic): [Linear, Linear] | null {
  const constants = positiveDivisors(Math.abs(c));
  for (const leading of positiveDivisors(a)) {
    for (const positive of constants) for (const tail of [positive, -positive]) {
      const otherLeading = a / leading, otherTail = c / tail;
      if (leading * otherTail + otherLeading * tail === b) return [{ leading, tail }, { leading: otherLeading, tail: otherTail }];
    }
  }
  return null;
}

const powers = (letters: string) => letters.replace(/([a-z])\1+/g, found => `${found[0]}^${found.length}`);

function formatted({ scalar, common, x, y }: Quadratic, factors: [Linear, Linear]): string {
  const content = scalar === 1 ? "" : scalar === -1 ? "-" : String(scalar);
  const order = [...factors].sort((a, b) => b.leading - a.leading || a.tail - b.tail);
  const text = ({ leading, tail }: Linear) => {
    const lead = (leading === 1 ? "" : leading) + x;
    const constant = Math.abs(tail) === 1 && y ? y : Math.abs(tail) + y;
    return `(${lead}${tail < 0 ? "-" : "+"}${constant})`;
  };
  const a = text(order[0]), b = text(order[1]);
  return content + powers(common) + (a === b ? a + "^2" : a + b);
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
function answerOf(polynomial: string): Answer | null {
  const form = readQuadratic(polynomial);
  const factors = form && integerFactors(form);
  const value = form && factors && formatted(form, factors);
  return value && validExpression(value) ? key(value) : null;
}

function readAnswer(polynomial: string): Answer | null {
  const form = readQuadratic(polynomial);
  if (!form) return null;
  const { a, b, c } = form;
  const discriminant = b * b - 4 * a * c;
  const root = Math.sqrt(discriminant);
  if (!Number.isInteger(root)) return null;
  const twice = 2 * a;
  const factor = (numerator: number): Linear => {
    const gcd = greatestCommonDivisor(numerator, twice);
    return { leading: twice / gcd, tail: -numerator / gcd };
  };
  const first = factor(-b - root), second = factor(-b + root);
  if (first.leading * second.leading !== a || first.tail * second.tail !== c ||
      first.leading * second.tail + second.leading * first.tail !== b) return null;
  const value = formatted(form, [first, second]);
  return validExpression(value) ? key(value) : null;
}

const number = (n: number): Notation => ({ kind: "num", text: String(n) });

function notation(terms: readonly Term[]): Notation {
  return { kind: "row", items: terms.flatMap(({ letters, coefficient }, i): Notation[] => {
    const magnitude = Math.abs(coefficient);
    const printed = [...letters.matchAll(/([a-z])\1*/g)].map((group): Notation => {
      const base: Notation = { kind: "var", name: group[1] };
      return group[0].length === 1 ? base : { kind: "power", base, exponent: number(group[0].length) };
    });
    return [
      ...(i > 0 || coefficient < 0 ? [{ kind: "sign" as const, sign: coefficient < 0 ? "−" as const : "+" as const }] : []),
      ...(magnitude !== 1 || !letters ? [number(magnitude)] : []),
      ...printed,
    ];
  }) };
}

export const factorQuadratic: Shape<Limits, Question> = {
  id: "poly.factor-quadratic",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "polynomials");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.polynomials) || raw.polynomials.length === 0 || raw.polynomials.length > 256) {
      return { ok: false, problem: "polynomials must list from 1 to 256 factorable quadratics" };
    }
    const polynomials = new Set<string>();
    for (const polynomial of raw.polynomials as unknown[]) {
      if (typeof polynomial !== "string" || polynomials.has(polynomial) || !answerOf(polynomial)) {
        return { ok: false, problem: "polynomials must be distinct quadratics with integer binomial factors" };
      }
      polynomials.add(polynomial);
    }
    return { ok: true, limits: { polynomials: [...polynomials] } };
  },
  ...smallSpace({
    list: ({ polynomials }: Limits) => polynomials.map(polynomial => ({ polynomial })),
    item: question => ({ question, answer: answerOf(question.polynomial)! }),
    width: question => answerOf(question.polynomial)!.parts[0].value.length,
    difficulty({ polynomial }) {
      const { a, b, c, scalar, common, y } = readQuadratic(polynomial)!;
      const leadingChoices = positiveDivisors(a).length;
      const signWork = Number(b < 0 && c > 0) + 2 * Number(c < 0);
      const extra = 4 * Number(Boolean(y)) + 7 * Number(scalar !== 1 || Boolean(common));
      return (signWork + extra) * 10000 + leadingChoices * 1000 + Math.abs(b) + Math.abs(c);
    },
  }),
  answer: ({ polynomial }) => answerOf(polynomial)!,
  face: ({ polynomial }) => expressionFace(notation(readQuadratic(polynomial)!.terms)),
  workedSteps({ polynomial }) {
    const form = readQuadratic(polynomial)!;
    const [first, second] = integerFactors(form)!;
    const answer = formatted(form, [first, second]);
    const { a, b, c, scalar, common, x, y } = form;
    const show = (number: number) => number < 0 ? `(${number})` : String(number);
    const steps: string[] = [];
    if (scalar !== 1 || common) {
      const shared = (scalar === 1 ? "" : String(scalar)) + powers(common);
      steps.push(`Take out the common factor ${shared}.`);
    }
    if (b === 0 && c < 0) {
      const left = (first.leading === 1 ? "" : String(first.leading)) + x;
      const right = (Math.abs(first.tail) === 1 && y ? "" : String(Math.abs(first.tail))) + y;
      steps.push(`Difference of squares: (${left})^2 - (${right})^2.`);
    } else if (first.leading === second.leading && first.tail === second.tail) {
      steps.push(`The last term is ${show(first.tail)} × ${show(first.tail)} = ${c}, and the two cross terms add to ${b}.`);
      steps.push(`The two factors match: ${formatted({ ...form, scalar: 1, common: "" }, [first, second])}.`);
    } else if (a === 1) {
      const [left, right] = [first.tail, second.tail].sort((u, v) => Math.abs(u) - Math.abs(v)).map(show);
      steps.push(`Product: ${left} × ${right} = ${c}.`, `Sum: ${left} + ${right} = ${b}.`);
    } else {
      const cross = [first.leading * second.tail, second.leading * first.tail].map(show);
      steps.push(`Leading and last: ${first.leading} × ${second.leading} = ${a} and ${show(first.tail)} × ${show(second.tail)} = ${c}.`,
        `Middle: ${cross.join(" + ")} = ${b}.`);
    }
    return [...steps, answer].map(text => ({ text, marks: [] }));
  },
  steps({ polynomial }) {
    const answer = answerOf(polynomial)!.parts[0].value;
    return [{ text: `${polynomial} = ${answer}`, marks: [] }, { text: answer, marks: [] }];
  },
  solveAgain(rows) {
    const printed = expressionOf(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const polynomial = printed.replaceAll("−", "-").replace(/\s+/g, "");
    const answer = readAnswer(polynomial);
    return answer ? { question: { polynomial }, answer } : null;
  },
};

function monicWorking(polynomial: string): { preparation: string[]; expression: string } | null {
  const form = readQuadratic(polynomial);
  if (!form || form.a !== 1 || form.scalar !== 1 || form.common || form.y) return null;
  if (form.b === 0 && form.c < 0) {
    const root = Math.sqrt(-form.c);
    if (!Number.isInteger(root)) return null;
    const expression = `${form.x}^2-${root}^2`;
    return { preparation: [`${polynomial} = ${expression}`], expression };
  }
  if (form.b <= 0 || form.c <= 0) return null;
  const factors = integerFactors(form);
  if (!factors || factors[0].tail === factors[1].tail) return null;
  const [first, second] = factors.map(({ tail }) => tail).sort((a, b) => a - b);
  return {
    preparation: [`${first} + ${second} = ${form.b}`, `${first} × ${second} = ${form.c}`],
    expression: polynomial,
  };
}

export const factorMonic: Shape<Limits, Question> = {
  ...factorQuadratic,
  id: "poly.factor-monic",
  version: 1,
  readLimits(raw) {
    const parsed = factorQuadratic.readLimits(raw);
    if (!parsed.ok) return parsed;
    return parsed.limits.polynomials.every(polynomial => monicWorking(polynomial))
      ? parsed
      : { ok: false, problem: "polynomials must be differences of two squares or monic trinomials with distinct positive factor constants" };
  },
  steps(question) {
    const work = monicWorking(question.polynomial)!;
    const answer = factorQuadratic.answer(question).parts[0].value;
    return [...work.preparation, `${work.expression} = ${answer}`, answer].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const read = factorQuadratic.solveAgain(rows);
    return read && monicWorking(read.question.polynomial) ? read : null;
  },
};
