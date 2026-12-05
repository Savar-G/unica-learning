import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type LimitRule, type ShapeRegistration } from "../shape-registration";

const all = {
  roots: { min: -5, max: 5 },
  slope: { min: -9, max: 9 },
  constant: { min: -9, max: 9 },
  remainderMagnitude: { min: 1, max: 20 },
};

const sequence = ({ min, max }: { min: number; max: number }) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const plus = (value: number) => value >= 0 ? `+${value}` : String(value);
const bracket = (root: number) => root ? `(x${plus(-root)})` : "x";
const rows = (h: number, k: number, y1: number, y2: number) =>
  line(`${bracket(h)}${bracket(k)};R(${h})=${y1},R(${k})=${y2}`);
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function pairOf(rule: LimitRule): LimitRule {
  return {
    ...rule,
    allows: (feature, limit) => Array.isArray(feature) && feature.length === 2 && feature.every(value => rule.allows(value, limit)),
  };
}

function read(printed: readonly string[]) {
  const text = expressionIn(printed);
  if (text === null) return null;
  const points = /;R\((-?\d+)\)=(-?\d+),R\((-?\d+)\)=(-?\d+)$/.exec(text);
  if (!points) return null;
  const [h, y1, k, y2] = points.slice(1).map(Number);
  if (h < -5 || k > 5 || h >= k || printed[0] !== rows(h, k, y1, y2)[0]) return null;
  const magnitudes = [Math.abs(y1), Math.abs(y2)];
  if (magnitudes.some(n => n < 1 || n > 20)) return null;
  const slope = (y2 - y1) / (k - h);
  const constant = y1 - h * slope;
  if (![slope, constant].every(n => Number.isInteger(n) && n >= -9 && n <= 9)) return null;
  const linear = slope === 0 ? "" : `${slope === 1 ? "" : slope === -1 ? "-" : slope}x`;
  const value = linear ? linear + (constant ? plus(constant) : "") : String(constant);
  return {
    answer: key(value),
    features: { roots: [h, k], slope, constant, remainderMagnitude: magnitudes },
    widths: { characters: text.length },
    steps: [
      `((${y2}) - (${y1})) ÷ ((${k}) - (${h})) = ${slope}`,
      `(${y1}) - (${slope}) × (${h}) = ${constant}`,
      value,
    ].map(said),
  };
}

const space = sequence(all.roots).flatMap(h => sequence({ min: h + 1, max: all.roots.max }).flatMap(k =>
  sequence(all.slope).flatMap(m => sequence(all.constant).flatMap(c => {
    const y1 = m * h + c, y2 = m * k + c;
    return [y1, y2].every(y => Math.abs(y) >= 1 && Math.abs(y) <= 20) ? [rows(h, k, y1, y2)] : [];
  })),
));

const flat = rows(-1, 1, 2, 2);
const differentIntercept = rows(-1, 1, 3, 3);
const tilted = rows(-1, 1, 1, 3);
const negativeSlope = rows(-3, 2, 7, -3);

export const linearRemainderFacts: ShapeRegistration = {
  id: "poly.remainder-linear",
  working: "line-equation",
  limits: {
    roots: pairOf(rangeLimit(-5, 5)),
    slope: rangeLimit(-9, 9),
    constant: rangeLimit(-9, 9),
    remainderMagnitude: pairOf(rangeLimit(1, 20)),
  },
  read,
  space,
  cases: [{ name: "all linear remainders", limits: all }],
  smallSpaces: [{
    name: "three pairs of roots for x+2",
    limits: { ...all, roots: { min: -1, max: 1 }, slope: { min: 1, max: 1 }, constant: { min: 2, max: 2 } },
    questions: [rows(-1, 0, 1, 2), tilted, rows(0, 1, 2, 3)],
  }],
  witnesses: [
    { limit: "roots", limits: { ...all, roots: { min: -1, max: 1 } }, inside: flat, outside: negativeSlope },
    { limit: "slope", limits: { ...all, slope: { min: 0, max: 0 } }, inside: flat, outside: tilted },
    { limit: "constant", limits: { ...all, constant: { min: 2, max: 2 } }, inside: flat, outside: differentIntercept },
    { limit: "remainderMagnitude", limits: { ...all, remainderMagnitude: { min: 2, max: 2 } }, inside: flat, outside: tilted },
  ],
  harder: [{ name: "subtract signed remainders and use a signed slope", easier: flat, harder: negativeSlope }],
  examples: [
    {
      name: "negative slope and positive constant",
      rows: negativeSlope,
      answer: key("-2x+1"),
      steps: ["((-3) - (7)) ÷ ((2) - (-3)) = -2", "(7) - (-2) × (-3) = 1", "-2x+1"].map(said),
    },
    {
      name: "constant remainder",
      rows: flat,
      answer: key("2"),
      steps: ["((2) - (2)) ÷ ((1) - (-1)) = 0", "(2) - (0) × (-1) = 2", "2"].map(said),
    },
    {
      name: "zero constant term",
      rows: rows(-1, 1, -1, 1),
      answer: key("x"),
      steps: ["((1) - (-1)) ÷ ((1) - (-1)) = 1", "(-1) - (1) × (-1) = 0", "x"].map(said),
    },
  ],
  refusedLimits: [{ name: "only one root", raw: { ...all, roots: { min: 0, max: 0 } }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "same root with different values", rows: rows(-1, -1, 1, 3) },
    { name: "same root with matching values", rows: rows(-1, -1, 2, 2) },
    { name: "roots in descending order", rows: rows(1, -1, 3, 1) },
    { name: "zero remainder value", rows: rows(-1, 1, 0, 2) },
    { name: "slope is fractional", rows: rows(-1, 1, 2, 3) },
    { name: "slope is out of bounds", rows: rows(0, 1, -5, 5) },
    { name: "constant is out of bounds", rows: rows(-1, 1, 10, 10) },
    { name: "noncanonical zero factor", rows: line("(x+0)(x-1);R(0)=2,R(1)=3") },
    { name: "brackets do not match the values", rows: line("(x+2)(x-1);R(-1)=1,R(1)=3") },
  ],
};
