import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

// Quadratic equations with rational solutions, read the way a child reads them: every printed equation is solved again
// from its own text with exact fractions, and the space is made by solving backwards from chosen solutions.
type Fraction = readonly [top: bigint, bottom: bigint];
const big = BigInt;
const gcdOf = (a: bigint, b: bigint): bigint => (b === big(0) ? (a < big(0) ? -a : a) : gcdOf(b, a % b));
const reduced = (top: bigint, bottom: bigint): Fraction => {
  const g = gcdOf(top, bottom) || big(1), sign = bottom < big(0) ? big(-1) : big(1);
  return [sign * top / g, sign * bottom / g];
};
const plus = ([a, b]: Fraction, [c, d]: Fraction): Fraction => reduced(a * d + c * b, b * d);

interface Parsed { a: number; b: number; c: number }
/** The whole-number equation that the printed text says, or null. */
function parse(equation: string): Parsed | null {
  const sides = equation.split("=");
  if (sides.length !== 2) return null;
  const sums: Record<string, Fraction> = { "x^2": [big(0), big(1)], x: [big(0), big(1)], "": [big(0), big(1)] };
  for (const [index, side] of sides.entries()) {
    const terms = side.match(/[+-]?[^+-]+/g);
    if (!terms || terms.join("") !== side) return null;
    for (const term of terms) {
      const found = /^([+-]?)(\d+(?:\.\d)?|)(x\^2|x|)(?:\/(\d+))?$/.exec(term);
      if (!found || (found[2] === "" && found[3] === "")) return null;
      const [whole, decimals = ""] = (found[2] || "1").split(".");
      const value = reduced(big((found[1] === "-" ? "-" : "") + whole + decimals), big(10) ** big(decimals.length) * big(found[4] ?? 1));
      sums[found[3]] = plus(sums[found[3]], index === 0 ? value : [-value[0], value[1]]);
    }
  }
  const scale = Object.values(sums).reduce((n, [, bottom]) => n * bottom / gcdOf(n, bottom), big(1));
  const [a, b, c] = ["x^2", "x", ""].map(name => Number(sums[name][0] * scale / sums[name][1]));
  return { a, b, c };
}

/** The solutions of a x^2 + b x + c = 0 as the answer text, or null when they are not rational and distinct. */
function solve({ a, b, c }: Parsed): string | null {
  const discriminant = b * b - 4 * a * c;
  const root = Math.round(Math.sqrt(discriminant));
  if (a === 0 || discriminant <= 0 || root * root !== discriminant) return null;
  const found = [-root, root].map(sign => reduced(big(-b + sign), big(2 * a)));
  found.sort((p, q) => Number(p[0] * q[1] - q[0] * p[1]));
  return found.map(([top, bottom]) => (bottom === big(1) ? String(top) : `${top}/${bottom}`)).join(", ");
}

/** The factors of the whole-number equation, one for each solution and the number left in front. */
function working({ a, b, c }: Parsed, value: string): readonly [string, string] {
  const content = [a, b, c].reduce((n, m) => Number(gcdOf(big(n), big(m))), 0);
  const parts = value.split(", ").map(text => text.split("/").map(Number));
  const factors = parts.map(([top, bottom = 1]) => `(${bottom === 1 ? "" : bottom}x${top > 0 ? "-" + top : "+" + -top})`);
  const front = a / content / parts.reduce((n, [, bottom = 1]) => n * bottom, 1);
  const terms = [[a / content, "x^2"], [b / content, "x"], [c / content, ""]] as const;
  const text = terms.filter(([n]) => n !== 0).map(([n, letters], index) => {
    const magnitude = Math.abs(n) === 1 && letters ? "" : String(Math.abs(n));
    return (n < 0 ? "-" : index === 0 ? "" : "+") + magnitude + letters;
  }).join("");
  return [`${text} = ${front === 1 ? "" : front}${factors.join("")}`, value];
}

interface Entry { text: string; mode: string; size: number }
const entries = new Map<string, Entry>();
const signed = (n: number, letters = "") => (n === 0 ? "" : (n < 0 ? "-" : "+") + (Math.abs(n) === 1 && letters ? "" : Math.abs(n)) + letters);
const lead = (text: string) => text.replace(/^\+/, "");
function record(equation: string, mode: string, size: number) {
  entries.set(`${equation}, x`, { text: `${equation}, x`, mode, size });
}

const nonzero = Array.from({ length: 19 }, (_, i) => i - 9).filter(n => n !== 0);
for (const r of nonzero) for (const s of nonzero.filter(n => n > r)) {
  const [b, c] = [-(r + s), r * s], size = Math.max(Math.abs(r), Math.abs(s));
  record(`${lead(signed(c))}${signed(b, "x")}+x^2=0`, "rearranged", size);
  record(b === 0 ? `x^2=${-c}` : `x^2${signed(c)}=${lead(signed(-b, "x"))}`, "rearranged", size);
}
// a x^2 + b x + c = 0 with a from 2 to 5: by its solutions, a number of the form n/d with n up to 9 in size.
const reducedRoots = (a: number, b: number, c: number) => {
  const text = solve({ a, b, c });
  return text?.split(", ").map(part => part.split("/").map(Number) as [number, number?]) ?? null;
};
for (let a = 2; a <= 5; a++) for (let b = -30; b <= 30; b++) for (let c = -30; c <= 30; c++) {
  if (c === 0) continue;
  const found = reducedRoots(a, b, c);
  if (!found || found.some(([top]) => Math.abs(top) > 9)) continue;
  const denominators = found.map(([, bottom = 1]) => bottom);
  const content = Number(gcdOf(gcdOf(big(a), big(Math.abs(b))), big(Math.abs(c))));
  const wholeMultiple = denominators.every(d => d === 1);
  const primitive = content === 1 && denominators[0] * denominators[1] === a;
  if (wholeMultiple || primitive) record(`${lead(signed(a, "x^2"))}${signed(b, "x")}${signed(c)}=0`, "leading", a);
}
// A whole-number equation divided by the number that clears what is printed.
const over = (top: number, clearer: number, letters: string) => {
  if (top === 0) return "";
  const g = Number(gcdOf(big(Math.abs(top)), big(clearer))), [n, d] = [top / g, clearer / g];
  if (d === 1) return signed(n, letters);
  return `${n < 0 ? "-" : "+"}${Math.abs(n) === 1 && letters ? "" : Math.abs(n)}${letters}/${d}`;
};
for (let a = 1; a <= 4; a++) for (const r of nonzero.filter(n => Math.abs(n) <= 8)) for (const s of nonzero.filter(n => Math.abs(n) <= 8 && n > r)) {
  const [b, c] = [-a * (r + s), a * r * s];
  if (Math.abs(b) > 12 || Math.abs(c) > 12) continue;
  for (const clearer of [2, 3, 4, 5, 10]) {
    const bottoms = [a, b, c].map(top => clearer / Number(gcdOf(big(Math.abs(top)), big(clearer))));
    const lcm = bottoms.reduce((n, d) => n * d / Number(gcdOf(big(n), big(d))), 1);
    if (bottoms.every(d => d <= 5) && lcm === clearer) {
      record(`${lead([over(a, clearer, "x^2"), over(b, clearer, "x"), over(c, clearer, "")].join(""))}=0`, "cleared", clearer);
    }
    if (clearer === 10 && [2, 5].every(factor => [a, b, c].some(top => top % factor !== 0))) {
      const decimal = (top: number, letters: string) => {
        if (top === 0) return "";
        const value = top / 10, sign = value < 0 ? "-" : "+", size = Math.abs(value);
        return Number.isInteger(value) ? signed(value, letters) : `${sign}${size.toFixed(1)}${letters}`;
      };
      record(`${lead([decimal(a, "x^2"), decimal(b, "x"), decimal(c, "")].join(""))}=0`, "cleared", 10);
    }
  }
}

const all = { mode: "any", size: { min: 1, max: 10 } };
const entryRows = (text: string): Rows => line(text);

function evidence(entry: Entry) {
  const parsed = parse(entry.text.slice(0, -3))!;
  const value = solve(parsed)!;
  const answer: Answer = { parts: [{ name: "answer", kind: "quadratic-solutions", value }] };
  return { answer, features: { mode: entry.mode, size: entry.size }, widths: { characters: Math.max(entry.text.length, value.length) }, steps: working(parsed, value).map(said) };
}
const example = (name: string, text: string) => {
  const found = evidence(entries.get(text)!);
  return { name, rows: line(text), answer: found.answer, steps: found.steps };
};

export const quadraticSolveFacts: ShapeRegistration = {
  id: "quad.rational-solve",
  working: "quadratic-factor",
  limits: { mode: choiceLimit(["rearranged", "leading", "cleared"], "any"), size: rangeLimit(1, 10) },
  space: [...entries.keys()].map(entryRows),
  read(rows) {
    const text = expressionIn(rows);
    const entry = text === null ? undefined : entries.get(text);
    return entry ? evidence(entry) : null;
  },
  cases: [
    { name: "the three forms", limits: all },
    { name: "small leading numbers", limits: { mode: "leading", size: { min: 2, max: 3 } } },
    { name: "cleared by a small number", limits: { mode: "cleared", size: { min: 2, max: 6 } } },
  ],
  smallSpaces: [{
    name: "solutions of one and minus one",
    limits: { mode: "rearranged", size: { min: 1, max: 1 } },
    questions: [entryRows("-1+x^2=0, x"), entryRows("x^2=1, x")],
  }],
  witnesses: [
    { limit: "mode", limits: { ...all, mode: "rearranged" }, inside: entryRows("8-6x+x^2=0, x"), outside: entryRows("2x^2+7x+3=0, x") },
    { limit: "size", limits: { ...all, size: { min: 2, max: 4 } }, inside: entryRows("8-6x+x^2=0, x"), outside: entryRows("-45+4x+x^2=0, x") },
  ],
  harder: [{ name: "a leading number before the factors", easier: entryRows("8-6x+x^2=0, x"), harder: entryRows("2x^2+7x+3=0, x") }],
  examples: [
    example("monic, out of order", "8-6x+x^2=0, x"),
    example("a leading number", "2x^2+7x+3=0, x"),
    example("fractions to clear", "x^2/2-5x/2+3=0, x"),
  ],
  refusedLimits: [{ name: "a size of zero", raw: { ...all, size: { min: 0, max: 3 } }, problem: "size must be from 1 to 10" }],
  refusedRows: [
    { name: "no real solutions", rows: line("x^2+1=0, x") },
    { name: "irrational solutions", rows: line("x^2-2=0, x") },
    { name: "a repeated solution", rows: line("x^2+4x+4=0, x") },
  ],
};
