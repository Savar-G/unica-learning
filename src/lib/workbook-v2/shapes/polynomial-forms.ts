import type { Answer, Notation } from "../contract";
import { notationText } from "../notation";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

// Powers and products in two variables with integer coefficients, to expand and collect.
const forms = [
  "monomial-power",
  "square-or-conjugates",
  "two-binomials",
  "group-square",
  "cube",
  "cube-product",
  "pair-conjugates",
  "common-expression",
  "paired-cubes",
] as const;
type Form = (typeof forms)[number];
interface Limits { form: Form | "any"; n: Range }
interface Question { form: Form; n: number }

/** A term c·x^a·y^b. */
interface Term { c: number; a: number; b: number }
/** A written factor: its terms, how many times it is multiplied by itself, and whether it is in brackets. */
interface Factor { terms: Term[]; power: number; bracket: boolean }

const t = (c: number, a: number, b: number): Term => ({ c, a, b });
const group = (power: number, ...terms: Term[]): Factor => ({ terms, power, bracket: true });

function factorsOf({ form, n }: Question): Factor[] {
  switch (form) {
    case "monomial-power": return [group(3, t(-n, 2, 1))];
    case "square-or-conjugates":
      return n % 2 === 1 ? [group(2, t(1, 1, 0), t(n, 0, 1))] : [group(1, t(1, 1, 0), t(n, 0, 1)), group(1, t(1, 1, 0), t(-n, 0, 1))];
    case "two-binomials": return [group(1, t(n, 1, 0), t(1, 0, 1)), group(1, t(1, 1, 0), t(n + 1, 0, 1))];
    case "group-square": return [group(2, t(1, 1, 0), t(1, 0, 1), t(n, 0, 0))];
    case "cube": return [group(3, t(1, 1, 0), t(-n, 0, 1))];
    case "cube-product": return [group(1, t(1, 1, 0), t(-n, 0, 1)), group(1, t(1, 2, 0), t(n, 1, 1), t(n * n, 0, 2))];
    case "pair-conjugates":
      return [group(1, t(1, 1, 0), t(n, 0, 0)), group(1, t(1, 1, 0), t(n + 1, 0, 0)), group(1, t(1, 1, 0), t(-n, 0, 0)), group(1, t(1, 1, 0), t(-n - 1, 0, 0))];
    case "common-expression":
      return [{ terms: [t(1, 1, 0)], power: 1, bracket: false }, group(1, t(1, 1, 0), t(2 * n, 0, 0)), group(1, t(1, 1, 0), t(n - 1, 0, 0)), group(1, t(1, 1, 0), t(n + 1, 0, 0))];
    case "paired-cubes": return [group(3, t(1, 1, 0), t(-n, 0, 1)), group(3, t(1, 1, 0), t(n, 0, 1))];
  }
}

type Polynomial = Map<string, number>;
const keyOf = (a: number, b: number) => `${a},${b}`;
function multiply(left: Polynomial, right: readonly Term[]): Polynomial {
  const product: Polynomial = new Map();
  for (const [key, c] of left) {
    const [a, b] = key.split(",").map(Number);
    for (const term of right) {
      const at = keyOf(a + term.a, b + term.b);
      product.set(at, (product.get(at) ?? 0) + c * term.c);
    }
  }
  return product;
}
function expand(factors: readonly Factor[]): Polynomial {
  let result: Polynomial = new Map([[keyOf(0, 0), 1]]);
  for (const { terms, power } of factors) for (let i = 0; i < power; i++) result = multiply(result, terms);
  return result;
}

const letters = (a: number, b: number) =>
  (a ? (a === 1 ? "x" : `x^${a}`) : "") + (b ? (b === 1 ? "y" : `y^${b}`) : "");
/** A collected polynomial, the highest total degree first, then x before y. */
function collected(polynomial: Polynomial): string {
  const terms = [...polynomial].filter(([, c]) => c !== 0).map(([key, c]) => ({ c, a: Number(key.split(",")[0]), b: Number(key.split(",")[1]) }))
    .sort((p, q) => q.a + q.b - (p.a + p.b) || q.a - p.a);
  return terms.map(({ c, a, b }, index) => {
    const body = letters(a, b);
    return (c < 0 ? "-" : index === 0 ? "" : "+") + (Math.abs(c) === 1 && body ? "" : String(Math.abs(c))) + body;
  }).join("");
}

const num = (n: number): Notation => ({ kind: "num", text: String(n) });
const row = (items: Notation[]): Notation => items.length === 1 ? items[0] : { kind: "row", items };
function termNotation({ c, a, b }: Term, first: boolean): Notation[] {
  const body: Notation[] = [];
  for (const [name, power] of [["x", a], ["y", b]] as const) {
    if (!power) continue;
    const variable: Notation = { kind: "var", name };
    body.push(power === 1 ? variable : { kind: "power", base: variable, exponent: num(power) });
  }
  return [
    ...(c < 0 ? [{ kind: "sign", sign: "−" } as const] : first ? [] : [{ kind: "sign", sign: "+" } as const]),
    ...(Math.abs(c) !== 1 || body.length === 0 ? [num(Math.abs(c))] : []),
    ...body,
  ];
}
function factorNotation({ terms, power, bracket }: Factor): Notation {
  const body = row(terms.flatMap((term, index) => termNotation(term, index === 0)));
  if (!bracket) return body;
  const grouped: Notation = { kind: "group", body };
  return power === 1 ? grouped : { kind: "power", base: grouped, exponent: num(power) };
}
const notation = (question: Question): Notation => row(factorsOf(question).map(factorNotation));

const plain = (text: string) => text.replaceAll("−", "-").replace(/\s+/g, "");
const compact = (question: Question) => plain(notationText(notation(question)));

function intermediate({ form, n }: Question): string {
  const squared = n * n;
  const next = n + 1;
  switch (form) {
    case "monomial-power": return `(-${n})^3(x^2)^3y^3`;
    case "square-or-conjugates": return n % 2 === 1
      ? `x^2+2x(${n}y)+(${n}y)^2` : `x^2-(${n}y)^2`;
    case "two-binomials": return `${n}x^2+${n * next}xy+xy+${next}y^2`;
    case "group-square": return `(x+y)^2+${2 * n}(x+y)+${squared}`;
    case "cube": return `x^3-3x^2(${n}y)+3x(${n}y)^2-(${n}y)^3`;
    case "cube-product": return `x^3-(${n}y)^3`;
    case "pair-conjugates": return `(x^2-${squared})(x^2-${next * next})`;
    case "common-expression": return `(x^2+${2 * n}x)(x^2+${2 * n}x+${squared - 1})`;
    case "paired-cubes": return `(x^2-${squared}y^2)^3`;
  }
}

function list({ form, n }: Limits): Question[] {
  const out: Question[] = [];
  for (const one of forms) {
    if (form !== "any" && form !== one) continue;
    for (let value = n.min; value <= n.max; value++) out.push({ form: one, n: value });
  }
  return out;
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const answer = (question: Question): Answer => key(collected(expand(factorsOf(question))));

// Every question that any limits can ask, found again from its printed text.
const BOUND: Range = { min: 2, max: 18 };
const printed = new Map<string, Question>();
for (const form of forms) for (let n = BOUND.min; n <= BOUND.max; n++) printed.set(compact({ form, n }), { form, n });

/**
 * Read the printed expression again without the generator: evaluate it exactly with x = 2^40 and y = 2^400. No exponent
 * of x reaches ten and no coefficient reaches 2^39, so the balanced digits of the result in base 2^40 are the signed
 * coefficients of the collected polynomial, the place of a digit saying its powers of x and of y.
 */
function readAnswer(text: string): Answer | null {
  const base = BigInt(2) ** BigInt(40), values = { x: base, y: base ** BigInt(10) };
  let at = 0;
  const digits = (): bigint | null => {
    const found = /^\d{1,9}/.exec(text.slice(at));
    if (!found) return null;
    at += found[0].length;
    return BigInt(found[0]);
  };
  function term(sign: bigint): bigint | null {
    let value = sign, any = false;
    const coefficient = digits();
    if (coefficient !== null) { value *= coefficient; any = true; }
    while (/^[xy]/.test(text.slice(at))) {
      const letter = text[at++] === "x" ? "x" : "y";
      let power = 1;
      if (text[at] === "^") { power = Number(text[at + 1]); at += 2; }
      if (!(power >= 2 && power <= 9) && power !== 1) return null;
      value *= values[letter] ** BigInt(power);
      any = true;
    }
    return any ? value : null;
  }
  function sum(): bigint | null {
    let total = BigInt(0), first = true;
    while (at < text.length && text[at] !== ")") {
      let sign = BigInt(1);
      if (text[at] === "+" || text[at] === "-") { sign = text[at] === "-" ? BigInt(-1) : BigInt(1); at++; }
      else if (!first) return null;
      const next = term(sign);
      if (next === null) return null;
      total += next;
      first = false;
    }
    return first ? null : total;
  }
  let product = BigInt(1), factors = 0;
  while (at < text.length) {
    let factor: bigint | null;
    if (text[at] === "(") {
      at++;
      factor = sum();
      if (factor === null || text[at++] !== ")") return null;
      if (text[at] === "^") {
        const power = Number(text[at + 1]);
        if (!(power >= 2 && power <= 9)) return null;
        at += 2;
        factor **= BigInt(power);
      }
    } else {
      factor = term(BigInt(1));
      if (factor === null) return null;
    }
    product *= factor;
    if (++factors > 4) return null;
  }
  const polynomial: Polynomial = new Map();
  let rest = product;
  for (let place = 0; rest !== BigInt(0); place++) {
    const digit = (rest % base + base + base / BigInt(2)) % base - base / BigInt(2);
    rest = (rest - digit) / base;
    if (digit !== BigInt(0)) polynomial.set(keyOf(place % 10, Math.floor(place / 10)), Number(digit));
  }
  return key(collected(polynomial));
}

export const polynomialForms: Shape<Limits, Question> = {
  id: "poly.expand-forms",
  version: 1,
  answerKind: "simplified-expression",
  readLimits: raw => readLimitsThat<Limits>(
    readLimitFields(raw, { n: BOUND }, { form: [...forms, "any"] }),
    l => list(l).length,
  ),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ form, n }) => 100 * forms.indexOf(form) + n,
    width: question => answer(question).parts[0].value.length,
  }),
  answer,
  face: question => expressionFace(notation(question)),
  steps(question) {
    const value = answer(question).parts[0].value;
    const text = compact(question);
    const middle = intermediate(question);
    return [`${text} = ${middle}`, `${middle} = ${value}`, value].map(line => ({ text: line, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text || text !== text.trim() || /\d\s+\d/.test(text)) return null;
    const compactText = plain(text);
    const question = printed.get(compactText);
    if (!question) return null;
    const found = readAnswer(compactText);
    return found ? { question: { ...question }, answer: found } : null;
  },
};
