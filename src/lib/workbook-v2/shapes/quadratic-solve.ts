import { greatestCommonDivisor, type Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

// A quadratic equation with whole or fractional solutions. "rearranged" is monic and written out of order or with a
// term on the right, "leading" has a leading number of 2 to 5, and "cleared" has fraction or decimal coefficients that
// the lowest common denominator clears (2, 3, 4, 5, or 10 for decimals). The solutions are whole numbers there, so the
// denominator of every term divides that of the leading one: no larger denominator can be the lowest common one.
// size is the largest solution, the leading number, or that denominator.
const modes = ["rearranged", "leading", "cleared"] as const;
type Mode = (typeof modes)[number];
interface Limits { mode: Mode | "any"; size: Range }
/** The whole-number equation a x^2 + b x + c = 0, how it is written, and (cleared) the number that cleared it. */
interface Question { mode: Mode; a: number; b: number; c: number; style: "scrambled" | "sided" | "fractions" | "decimals" | "plain"; clearer: number }

const bounds: Range = { min: 1, max: 10 };
const gcd = (a: number, b: number) => greatestCommonDivisor(a, b) || 1;
const lcm = (a: number, b: number) => (a / gcd(a, b)) * b;

const first = (text: string) => text;
const withSign = (text: string) => (text.startsWith("-") ? text : "+" + text);
const join = (terms: readonly string[]) => terms.filter(term => term !== "").map((term, i) => (i === 0 ? first(term) : withSign(term))).join("");
const whole = (n: number, letters: string) => (n === 0 ? "" : letters && Math.abs(n) === 1 ? (n < 0 ? "-" : "") + letters : String(n) + letters);

/** One term over a number: x^2/2, 3x/4, 1/2, or in decimals 0.3x. */
function scaled(top: number, clearer: number, style: Question["style"], letters: string): string {
  if (top === 0) return "";
  if (style === "decimals") {
    const value = top / clearer;
    return Number.isInteger(value) ? whole(value, letters) : `${value < 0 ? "-" : ""}${letters && Math.abs(value) === 1 ? "" : Math.abs(value).toFixed(1)}${letters}`;
  }
  const divisor = gcd(Math.abs(top), clearer), numerator = top / divisor, denominator = clearer / divisor;
  if (denominator === 1) return whole(numerator, letters);
  const sign = numerator < 0 ? "-" : "";
  const magnitude = Math.abs(numerator);
  return letters ? `${sign}${magnitude === 1 ? "" : magnitude}${letters}/${denominator}` : `${sign}${magnitude}/${denominator}`;
}

function equationText({ mode, a, b, c, style, clearer }: Question): string {
  if (mode === "leading") return `${join([whole(a, "x^2"), whole(b, "x"), whole(c, "")])}=0`;
  if (mode === "cleared") return `${join([scaled(a, clearer, style, "x^2"), scaled(b, clearer, style, "x"), scaled(c, clearer, style, "")])}=0`;
  if (style === "scrambled") return `${join([whole(c, ""), whole(b, "x"), "x^2"])}=0`;
  return b === 0 ? `x^2=${-c}` : `${join(["x^2", whole(c, "")])}=${whole(-b, "x")}`;
}
const faceText = (q: Question) => `${equationText(q)}, x`;

const roots = ({ a, b, c }: Question): string => {
  const discriminant = b * b - 4 * a * c;
  const root = Math.sqrt(discriminant);
  const values = [...new Set([(-b - root) / (2 * a), (-b + root) / (2 * a)].map(value => {
    const top = Math.round(value * 2 * a), bottom = 2 * a, divisor = gcd(Math.abs(top), bottom);
    return divisor === bottom ? String(top / divisor) : `${top / divisor}/${bottom / divisor}`;
  }))];
  return values.sort((x, y) => toNumber(x) - toNumber(y)).join(", ");
};
const toNumber = (text: string) => { const [top, bottom = "1"] = text.split("/"); return Number(top) / Number(bottom); };
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "quadratic-solutions", value }] });
const answer = (q: Question) => key(roots(q));

const POOL: Question[] = [];
const known = new Set<string>();
function add(question: Question) {
  const text = faceText(question);
  if (known.has(text)) return;
  known.add(text);
  POOL.push(question);
}
const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const signedRoots = range(-9, 9).filter(n => n !== 0);

for (const r of signedRoots) for (const s of signedRoots) {
  if (r >= s) continue;
  for (const style of ["scrambled", "sided"] as const) add({ mode: "rearranged", a: 1, b: -(r + s), c: r * s, style, clearer: 1 });
}
// (px + q)(rx + t) with whole or fractional solutions, or a whole-number multiple of two whole solutions.
for (const p of [1, 2, 3, 4, 5]) for (const r of [1, 2, 3, 4, 5]) {
  if (p > r || p * r < 2 || p * r > 5) continue;
  for (const q of range(-9, 9)) for (const t of range(-9, 9)) {
    if (q === 0 || t === 0 || gcd(p, Math.abs(q)) !== 1 || gcd(r, Math.abs(t)) !== 1 || q * r === t * p) continue;
    const [a, b, c] = [p * r, p * t + q * r, q * t];
    if (Math.abs(b) <= 30 && Math.abs(c) <= 30) add({ mode: "leading", a, b, c, style: "plain", clearer: 1 });
  }
}
for (const a of [2, 3, 4, 5]) for (const r of signedRoots) for (const s of signedRoots) {
  if (r >= s) continue;
  const [b, c] = [-a * (r + s), a * r * s];
  if (Math.abs(b) <= 30 && Math.abs(c) <= 30) add({ mode: "leading", a, b, c, style: "plain", clearer: 1 });
}
// A whole-number equation divided by the lowest common denominator of what is printed.
for (const a of [1, 2, 3, 4]) for (const r of signedRoots.filter(n => Math.abs(n) <= 8)) for (const s of signedRoots.filter(n => Math.abs(n) <= 8)) {
  if (r >= s) continue;
  const [b, c] = [-a * (r + s), a * r * s];
  if (Math.abs(b) > 12 || Math.abs(c) > 12) continue;
  for (const clearer of [2, 3, 4, 5, 10]) {
    const denominators = [a, b, c].map(top => clearer / gcd(Math.abs(top), clearer));
    if (denominators.every(d => d <= 5) && denominators.reduce(lcm, 1) === clearer) add({ mode: "cleared", a, b, c, style: "fractions", clearer });
    if (clearer === 10 && gcd(gcd(gcd(Math.abs(a), Math.abs(b)), Math.abs(c)), 10) === 1) add({ mode: "cleared", a, b, c, style: "decimals", clearer });
  }
}

const sizeOf = ({ mode, a, b, c, clearer }: Question): number => {
  if (mode === "leading") return a;
  if (mode === "cleared") return clearer;
  const discriminant = Math.sqrt(b * b - 4 * c);
  return Math.max(Math.abs((-b - discriminant) / 2), Math.abs((-b + discriminant) / 2));
};
function list({ mode, size }: Limits): Question[] {
  return POOL.filter(q => (mode === "any" || q.mode === mode) && sizeOf(q) >= size.min && sizeOf(q) <= size.max);
}

const byText = new Map(POOL.map(q => [faceText(q), q]));

/** Collect the printed equation into whole coefficients: the exact reading of fractions and decimals. */
function readCoefficients(equation: string): [number, number, number] | null {
  const sides = equation.split("=");
  if (sides.length !== 2) return null;
  const total: Record<string, [bigint, bigint]> = { "x^2": [BigInt(0), BigInt(1)], x: [BigInt(0), BigInt(1)], "": [BigInt(0), BigInt(1)] };
  const add = (name: string, top: bigint, bottom: bigint) => {
    const [t, b] = total[name];
    const nt = t * bottom + top * b, nb = b * bottom;
    const g = BigInt(gcd(Number(nt < BigInt(0) ? -nt : nt), Number(nb)));
    total[name] = [nt / g, nb / g];
  };
  for (const [index, side] of sides.entries()) {
    const sign = BigInt(index === 0 ? 1 : -1);
    for (const term of side.match(/[+-]?[^+-]+/g) ?? []) {
      const found = /^([+-]?)(\d*\.?\d*)(x\^2|x)?(?:\/(\d+))?$/.exec(term);
      if (!found) return null;
      const [, signText, digits, letters = "", divisor] = found;
      if (digits === "" && letters === "") return null;
      const [whole, decimals = ""] = (digits || "1").split(".");
      let top = BigInt(whole + decimals), bottom = BigInt(10) ** BigInt(decimals.length);
      if (divisor) bottom *= BigInt(divisor);
      if (signText === "-") top = -top;
      add(letters, sign * top, bottom);
    }
  }
  const denominator = Object.values(total).reduce((n, [, b]) => lcm(n, Number(b)), 1);
  const [a, b, c] = ["x^2", "x", ""].map(name => Number(total[name][0] * BigInt(denominator) / total[name][1]));
  return [a, b, c];
}

function solveAgain(rows: readonly string[]) {
  const text = expressionOf(rows);
  if (!text?.endsWith(", x")) return null;
  const question = byText.get(text);
  const coefficients = question && readCoefficients(text.slice(0, -3));
  if (!question || !coefficients || coefficients[0] === 0) return null;
  const [a, b, c] = coefficients;
  const discriminant = b * b - 4 * a * c;
  const root = Math.round(Math.sqrt(discriminant));
  if (discriminant <= 0 || root * root !== discriminant) return null;
  const value = roots({ ...question, a, b, c });
  return { question, answer: key(value) };
}

export const quadraticSolve: Shape<Limits, Question> = {
  id: "quad.rational-solve",
  version: 1,
  answerKind: "quadratic-solutions",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { size: bounds }, { mode: [...modes, "any"] }), l => list(l).length),
  ...smallSpace({
    list,
    item: question => ({ question: { ...question }, answer: answer(question) }),
    difficulty: q => 1000 * modes.indexOf(q.mode) + 10 * sizeOf(q) + Number(q.style === "sided" || q.style === "decimals"),
    width: q => Math.max(faceText(q).length, roots(q).length),
  }),
  answer,
  face: q => expressionFace(faceText(q)),
  steps(q) {
    const g = gcd(gcd(Math.abs(q.a), Math.abs(q.b)), Math.abs(q.c));
    const [pa, pb, pc] = [q.a / g, q.b / g, q.c / g];
    const value = roots(q);
    // One linear factor for each solution, and the whole number left in front of them.
    const factors = value.split(", ").map(text => { const [top, bottom = 1] = text.split("/").map(Number); return { top, bottom }; });
    const written = factors.map(({ top, bottom }) => `(${bottom === 1 ? "" : bottom}x${top > 0 ? "-" + top : "+" + -top})`).join("");
    const multiplier = pa / factors.reduce((product, { bottom }) => product * bottom, 1);
    return [
      { text: `${join([whole(pa, "x^2"), whole(pb, "x"), whole(pc, "")])} = ${multiplier === 1 ? "" : multiplier}${written}`, marks: [] },
      { text: value, marks: [] },
    ];
  },
  solveAgain,
};
