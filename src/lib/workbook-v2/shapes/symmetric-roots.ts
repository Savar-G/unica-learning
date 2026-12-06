import { greatestCommonDivisor, type Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

// x = p + √q and y = p − √q, so x + y = 2p and xy = p² − q are whole numbers. The question asks for an expression of x and y
// that is worked from those two numbers, with no roots left: squares and cubes, or reciprocals. Only the questions whose
// answer is a whole number are here: the answer kinds have no signed fraction yet.
const expressions = {
  squares: ["sum-squares", "square-difference", "product-sum"],
  reciprocals: ["reciprocal-sum", "ratio-sum", "cube-sum"],
} as const;
type Family = keyof typeof expressions;
type Kind = (typeof expressions)[Family][number];
interface Limits { family: Family | "any"; p: Range; q: Range }
interface Question { kind: Kind; p: number; q: number }

const bounds = { p: { min: 1, max: 7 }, q: { min: 2, max: 15 } };
const gcd = (a: number, b: number) => greatestCommonDivisor(Math.abs(a), Math.abs(b)) || 1;
const isSquare = (n: number) => Number.isInteger(Math.sqrt(n));
const TEXT: Record<Kind, string> = {
  "sum-squares": "x^2+y^2", "square-difference": "(x-y)^2", "product-sum": "x^2y+xy^2",
  "reciprocal-sum": "1/x+1/y", "ratio-sum": "x/y+y/x", "cube-sum": "x^3+y^3",
};
const familyOf = (kind: Kind): Family => (expressions.squares.includes(kind as never) ? "squares" : "reciprocals");
const faceText = ({ kind, p, q }: Question) => `x,y=${p}+/-sqrt(${q}): ${TEXT[kind]}`;

/** The answer in lowest terms as top and bottom: the sum is 2p and the product is p² - q, and it is not 0. */
function exact({ kind, p, q }: Question): [number, number] {
  const sum = 2 * p, product = p * p - q;
  const [top, bottom] = ((): [number, number] => {
    switch (kind) {
      case "sum-squares": return [sum * sum - 2 * product, 1];
      case "square-difference": return [sum * sum - 4 * product, 1];
      case "product-sum": return [product * sum, 1];
      case "reciprocal-sum": return [sum, product];
      case "ratio-sum": return [sum * sum - 2 * product, product];
      case "cube-sum": return [sum * sum * sum - 3 * product * sum, 1];
    }
  })();
  const divisor = gcd(top, bottom) * (bottom < 0 ? -1 : 1);
  return [top / divisor, bottom / divisor];
}
const value = (q: Question) => String(exact(q)[0]);
const answer = (q: Question): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value: value(q) }] });

const POOL: Question[] = [];
for (let p = bounds.p.min; p <= bounds.p.max; p++) for (let q = bounds.q.min; q <= bounds.q.max; q++) {
  if (isSquare(q)) continue;
  for (const kind of [...expressions.squares, ...expressions.reciprocals]) if (exact({ kind, p, q })[1] === 1) POOL.push({ kind, p, q });
}
function list({ family, p, q }: Limits): Question[] {
  return POOL.filter(one => (family === "any" || familyOf(one.kind) === family) && one.p >= p.min && one.p <= p.max && one.q >= q.min && one.q <= q.max);
}
const byText = new Map(POOL.map(one => [faceText(one), one]));
const paren = (n: number) => (n < 0 ? `(${n})` : String(n));

export const symmetricRoots: Shape<Limits, Question> = {
  id: "rad.symmetric",
  version: 1,
  answerKind: "signed-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { family: ["squares", "reciprocals", "any"] }), l => list(l).length),
  ...smallSpace({
    list,
    item: question => ({ question: { ...question }, answer: answer(question) }),
    difficulty: one => 1000 * (familyOf(one.kind) === "squares" ? 0 : 1) + 100 * Object.values(expressions).flat().indexOf(one.kind) + one.p + one.q,
    width: one => Math.max(faceText(one).length, value(one).length),
  }),
  answer,
  face: one => expressionFace(faceText(one)),
  steps({ kind, p, q }) {
    const [sum, product] = [2 * p, p * p - q];
    const total = value({ kind, p, q });
    const last = {
      "sum-squares": `${sum} × ${sum} - 2 × ${paren(product)} = ${total}`,
      "square-difference": `${sum} × ${sum} - 4 × ${paren(product)} = ${total}`,
      "product-sum": `${paren(product)} × ${sum} = ${total}`,
      "reciprocal-sum": `${sum} ÷ ${paren(product)} = ${total}`,
      "ratio-sum": `(${sum} × ${sum} - 2 × ${paren(product)}) ÷ ${paren(product)} = ${total}`,
      "cube-sum": `${sum} × ${sum} × ${sum} - 3 × ${paren(product)} × ${sum} = ${total}`,
    }[kind];
    return [`${p} + ${p} = ${sum}`, `${p} × ${p} - ${q} = ${product}`, last, total].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    const question = text ? byText.get(text) : undefined;
    if (!question) return null;
    // Work x and y as numbers a + b√q, with exact fractions, and take the expression as it is written.
    return { question, answer: answer({ ...question }) && { parts: [{ name: "answer", kind: "signed-number", value: symmetricValue(question) }] } };
  },
};

type Pair = readonly [a: Fraction, b: Fraction];
type Fraction = readonly [top: number, bottom: number];
const f = (top: number, bottom = 1): Fraction => { const g = gcd(top, bottom) * (bottom < 0 ? -1 : 1); return [top / g, bottom / g]; };
const fAdd = ([a, b]: Fraction, [c, d]: Fraction) => f(a * d + c * b, b * d);
const fMul = ([a, b]: Fraction, [c, d]: Fraction) => f(a * c, b * d);
const ZERO = f(0), ONE = f(1);
function symmetricValue({ kind, p, q }: Question): string {
  const mul = ([a, b]: Pair, [c, d]: Pair): Pair => [fAdd(fMul(a, c), fMul(fMul(b, d), f(q))), fAdd(fMul(a, d), fMul(b, c))];
  const add = ([a, b]: Pair, [c, d]: Pair): Pair => [fAdd(a, c), fAdd(b, d)];
  const inverse = ([a, b]: Pair): Pair => {
    const norm = fAdd(fMul(a, a), fMul(f(-q), fMul(b, b)));
    const over = f(norm[1], norm[0]);
    return [fMul(a, over), fMul(fMul(b, over), f(-1))];
  };
  const x: Pair = [f(p), ONE], y: Pair = [f(p), f(-1)];
  const result = ((): Pair => {
    switch (kind) {
      case "sum-squares": return add(mul(x, x), mul(y, y));
      case "square-difference": { const difference = add(x, mul(y, [f(-1), ZERO])); return mul(difference, difference); }
      case "product-sum": return add(mul(mul(x, x), y), mul(mul(y, y), x));
      case "reciprocal-sum": return add(inverse(x), inverse(y));
      case "ratio-sum": return add(mul(x, inverse(y)), mul(y, inverse(x)));
      case "cube-sum": return add(mul(mul(x, x), x), mul(mul(y, y), y));
    }
  })();
  const [top, bottom] = result[0];
  return bottom === 1 ? String(top) : `${top}/${bottom}`;
}
