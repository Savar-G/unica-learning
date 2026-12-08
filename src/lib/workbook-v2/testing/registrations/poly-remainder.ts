import type { Answer } from "../../contract";
import { said } from "../fraction-facts";
import { oftenWide, rangeLimit, type ShapeRegistration } from "../shape-registration";

const all = {
  leading: { min: 1, max: 9 },
  divisorScale: { min: 1, max: 5 },
  divisorConstant: { min: -6, max: 6 },
  remainder: { min: -3000, max: 3000 },
};

const signedAnswer = (value: string): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value }] });
const span = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const sign = (n: number) => n > 0 ? `+${n}` : String(n);
const line = (division: string) => [`${division}R□`];
const rows = (coefficients: readonly number[], p: number, q: number) => {
  const [a, b, c, d] = coefficients;
  const dividend = `${a === 1 ? "" : a}x^3${sign(b)}x^2${c === 1 ? "+" : c === -1 ? "-" : sign(c)}x${sign(d)}`;
  return line(`(${dividend})/(${p === 1 ? "" : p}x${sign(q)})`);
};

function read(printed: readonly string[]) {
  if (printed.length !== 1 || !printed[0].endsWith("R□")) return null;
  const text = printed[0].slice(0, -2);
  const parts = text.match(/^\((\d*)x\^3([+-]\d+)x\^2([+-]\d*)x([+-]\d+)\)\/\((\d*)x([+-]\d+)\)$/);
  if (!parts) return null;
  const [, cubic, square, linear, constant, divisor, offset] = parts;
  const p = Number(divisor || 1);
  const q = Number(offset);
  const x = -q / p;
  const a = Number(cubic || 1);
  const b = Number(square);
  const c = Number(linear.length === 1 ? `${linear}1` : linear);
  const d = Number(constant);

  const leading = a / p ** 3;
  if (!Number.isInteger(leading) || leading < 1 || leading > 9 ||
      Math.abs(b) !== 2 * p ** 2 || Math.abs(c) !== p || Math.abs(d) !== 3 ||
      p < 1 || p > 5 || Math.abs(q) > 6 || q === 0 ||
      (p !== 1 && Number.isInteger(x)) || rows([a, b, c, d], p, q)[0] !== printed[0]) return null;

  // Direct substitution at the zero is integral for these scalings. Round floating-point noise.
  const value = String(Math.round(a * x ** 3 + b * x ** 2 + c * x + d));
  const root = p === 1 ? String(-q) : `${-q}/${p}`;
  const r = `(${root})`;
  return {
    answer: signedAnswer(value),
    features: { leading, divisorScale: p, divisorConstant: q, remainder: Number(value) },
    widths: { characters: text.length },
    steps: [
      `${p} × ${r} + (${q}) = 0`,
      `${a} × ${r} × ${r} × ${r} + (${b}) × ${r} × ${r} + (${c}) × ${r} + (${d}) = ${value}`,
      value,
    ].map(said),
  };
}

const space = span(1, 5).flatMap(p => span(-6, 6).filter(q => q !== 0 && (p === 1 || q % p !== 0)).flatMap(q =>
  span(1, 9).flatMap(a => [-2, 2].flatMap(b => [-1, 1].flatMap(c => [-3, 3].map(d =>
    rows([a * p ** 3, b * p ** 2, c * p, d], p, q))))),
));

const monic = line("(4x^3-2x^2+x+3)/(x-3)");
const fractional = line("(32x^3-8x^2+2x+3)/(2x-3)");
const easier = line("(x^3+2x^2-x-3)/(x+1)");

export const polynomialRemainderFacts: ShapeRegistration = {
  id: "poly.remainder",
  working: "fractions",
  limits: {
    leading: rangeLimit(1, 9),
    divisorScale: rangeLimit(1, 5),
    divisorConstant: rangeLimit(-6, 6),
    remainder: oftenWide(rangeLimit(-3000, 3000), all.remainder),
  },
  read,
  space,
  cases: [
    { name: "monic divisors", limits: { ...all, divisorScale: { min: 1, max: 1 } } },
    { name: "fractional divisor zeros", limits: { ...all, divisorScale: { min: 2, max: 5 } } },
  ],
  smallSpaces: [{
    name: "one cubic with remainder 96",
    limits: { leading: { min: 4, max: 4 }, divisorScale: { min: 1, max: 1 }, divisorConstant: { min: -3, max: -3 }, remainder: { min: 96, max: 96 } },
    questions: [monic],
  }],
  witnesses: [
    { limit: "leading", limits: { ...all, leading: { min: 4, max: 4 } }, inside: monic, outside: easier },
    { limit: "divisorScale", limits: { ...all, divisorScale: { min: 1, max: 1 } }, inside: monic, outside: fractional },
    { limit: "divisorConstant", limits: { ...all, divisorConstant: { min: -3, max: -3 } }, inside: monic, outside: easier },
    { limit: "remainder", limits: { ...all, remainder: { min: 96, max: 96 } }, inside: monic, outside: easier },
  ],
  harder: [{ name: "substitute a fractional divisor zero", easier, harder: fractional }],
  examples: [
    { name: "negative remainder", rows: easier, answer: signedAnswer("-1"), steps: [
      "1 × (-1) + (1) = 0",
      "1 × (-1) × (-1) × (-1) + (2) × (-1) × (-1) + (-1) × (-1) + (-3) = -1",
      "-1",
    ].map(said) },
    { name: "fractional zero", rows: fractional, answer: signedAnswer("96"), steps: [
      "2 × (3/2) + (-3) = 0",
      "32 × (3/2) × (3/2) × (3/2) + (-8) × (3/2) × (3/2) + (2) × (3/2) + (3) = 96",
      "96",
    ].map(said) },
  ],
  refusedLimits: [{ name: "zero constant", raw: { ...all, divisorConstant: { min: 0, max: 0 } }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "fractional remainder", rows: line("(x^3-2x^2+x-3)/(2x-3)") },
    { name: "integer zero for nonmonic divisor", rows: line("(32x^3-8x^2+2x+3)/(2x-4)") },
  ],
};
