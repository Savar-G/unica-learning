// Level 10 placement questions for factoring fourth-degree expressions completely (topic 10-6). The child types the whole
// product. An expression is a quadratic in x^2, or in a repeated x^2+px. The key comes from that structure. The second
// computation knows nothing of it: it evaluates the printed expression and searches for two quadratics that multiply to it.
import type { Answer } from "../contract";
import { validFactoredProduct } from "../polynomial-answer";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

/** x^2 + linear·x + constant. */
interface Quadratic { linear: number; constant: number }
/** t^2 + middle·t + last, where t is x^2 + linear·x. */
interface Form { linear: number; middle: number; last: number }
interface Question { expression: string }
interface Limits { expressions: string[] }

const MAX_EXPRESSION = 40;
const signed = (n: number) => n < 0 ? String(n) : `+${n}`;
const term = (coefficient: number, letter: string) =>
  coefficient === 0 ? "" : signed(coefficient).replace(/^([+-])1$/, "$1") + letter;
const coefficientOf = (text: string | undefined) => text === undefined ? 0 : /\d/.test(text) ? Number(text) : Number(`${text}1`);
const written = ({ linear, constant }: Quadratic) => `x^2${term(linear, "x")}${signed(constant)}`;

function readForm(expression: string): Form | null {
  const square = /^x\^4(?:([+-]\d*)x\^2)?([+-]\d+)$/.exec(expression);
  const repeated = /^\(x\^2([+-]\d*)x\)\^2(?:([+-]\d*)\(x\^2\1x\))?([+-]\d+)$/.exec(expression);
  const [linear, middle, last] = square ? [undefined, square[1], square[2]] : repeated ? repeated.slice(1) : [];
  if (last === undefined) return null;
  const form = { linear: coefficientOf(linear), middle: coefficientOf(middle), last: Number(last) };
  // Writing the form back refuses 1x, +0 and leading zeros.
  const group = form.linear ? `(x^2${term(form.linear, "x")})` : "";
  const again = group ? `${group}^2${term(form.middle, group)}${signed(form.last)}` : `x^4${term(form.middle, "x^2")}${signed(form.last)}`;
  return form.last !== 0 && again === expression ? form : null;
}

const wholeRoot = (n: number) => n >= 0 && Number.isInteger(Math.sqrt(n)) ? Math.sqrt(n) : null;

/** Two quadratics with the expression as their product: from its factors in t, else as a difference of squares. */
function quadraticsOf({ linear, middle, last }: Form): [Quadratic, Quadratic] | null {
  const spread = wholeRoot(middle ** 2 - 4 * last);
  if (spread !== null) return [{ linear, constant: (middle - spread) / 2 }, { linear, constant: (middle + spread) / 2 }];
  // x^4 + mx^2 + c^2 = (x^2 + c)^2 - (2c - m)x^2.
  const constant = wholeRoot(last);
  const b = linear === 0 && constant !== null ? wholeRoot(2 * constant - middle) : null;
  return b && constant ? [{ linear: b, constant }, { linear: -b, constant }] : null;
}

/** The finished product, or null unless every quadratic left in it has no real root, so no child can split it further. */
function productOf(quadratics: readonly Quadratic[], rootsOf: (quadratic: Quadratic) => number[]): string | null {
  const roots: number[] = [], whole: Quadratic[] = [];
  for (const quadratic of quadratics) {
    const found = rootsOf(quadratic);
    if (found.length === 2) roots.push(...found);
    else if (quadratic.linear ** 2 < 4 * quadratic.constant) whole.push(quadratic);
    else return null;
  }
  const factors = [
    ...roots.sort((a, b) => Math.abs(a) - Math.abs(b) || a - b).map(root => root === 0 ? null : `(x${signed(-root)})`),
    ...whole.sort((a, b) => b.linear - a.linear || a.constant - b.constant).map(quadratic => `(${written(quadratic)})`),
  ];
  if (factors.includes(null)) return null;
  const product = [...new Set(factors)].map(factor => {
    const times = factors.filter(one => one === factor).length;
    return times === 1 ? factor : `${factor}^${times}`;
  }).join("");
  return validFactoredProduct(product) ? product : null;
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function answerOf(expression: string): Answer | null {
  const form = expression.length <= MAX_EXPRESSION ? readForm(expression) : null;
  const quadratics = form && quadraticsOf(form);
  const value = quadratics && productOf(quadratics, ({ linear, constant }) => {
    const spread = wholeRoot(linear ** 2 - 4 * constant);
    return spread === null ? [] : [(-linear - spread) / 2, (-linear + spread) / 2];
  });
  return value ? key(value) : null;
}

const SEARCH = 24;
const integers = Array.from({ length: 2 * SEARCH + 1 }, (_, i) => i - SEARCH);

/** The printed expression at a whole number. */
function at(expression: string, x: number): number | null {
  const arithmetic = expression.replace(/\(([^()]+)\)\^2/g, "($1)×($1)").replace(/x\^4/g, "x×x×x×x").replace(/x\^2/g, "x×x")
    .replace(/(\d)(?=[x(])/g, "$1×").replace(/x/g, `(${x})`);
  const value = valueOf(arithmetic);
  return value && value.bottom === BigInt(1) ? Number(value.top) : null;
}

/** The key again, by search. Two monic quartics that agree at five points are the same. */
function searchedAnswer(expression: string): Answer | null {
  const points = [0, 1, -1, 2, -2];
  const values = points.map(x => at(expression, x));
  const [constant, one] = values;
  if (!constant || one === null || values.includes(null)) return null;
  for (const b of integers) {
    if (b === 0 || constant % b !== 0) continue;
    const d = constant / b;
    for (const a of integers) for (const c of integers) {
      if ((1 + a + b) * (1 + c + d) !== one || !points.every((x, i) => (x * x + a * x + b) * (x * x + c * x + d) === values[i])) continue;
      const value = productOf([{ linear: a, constant: b }, { linear: c, constant: d }], quadratic => {
        const roots = integers.filter(x => x * x + quadratic.linear * x + quadratic.constant === 0);
        return roots.length === 1 ? [roots[0], roots[0]] : roots;
      });
      return value ? key(value) : null;
    }
  }
  return null;
}

export const placementFactoring: Shape<Limits, Question> = {
  id: "placement.factor-quartic",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "expressions");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    const list: unknown = raw.expressions;
    if (!Array.isArray(list) || list.length === 0 || list.length > 30 || new Set(list).size !== list.length ||
      !list.every((one): one is string => typeof one === "string" && answerOf(one) !== null)) {
      return { ok: false, problem: "expressions must list from 1 to 30 distinct fourth-degree expressions that factor completely" };
    }
    return { ok: true, limits: { expressions: list } };
  },
  ...smallSpace({
    list: ({ expressions }: Limits) => expressions.map(expression => ({ expression })),
    item: question => ({ question, answer: answerOf(question.expression)! }),
    difficulty: ({ expression }) => expression.length,
    width: ({ expression }) => expression.length,
  }),
  face: ({ expression }) => expressionFace(expression),
  answer: ({ expression }) => answerOf(expression)!,
  steps: ({ expression }) => [{ text: answerOf(expression)!.parts[0].value, marks: [] }],
  solveAgain(rows) {
    const expression = expressionOf(rows);
    const answer = expression ? searchedAnswer(expression) : null;
    return expression && answer ? { question: { expression }, answer } : null;
  },
};
