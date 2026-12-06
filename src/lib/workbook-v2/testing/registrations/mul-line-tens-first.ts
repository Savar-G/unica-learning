import type { Range } from "../../shapes/shape";
import { rangeLimit, step, wholeAnswer, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max: number): Range => ({ min, max });
const row = (tens: number, other: number): Rows => [`${tens} × ${other}=□`];
const allTens = [20, 30, 40, 50, 60, 70, 80, 90];
const wide = { tens: range(20, 90), other: range(10, 999) };
const actual = { ...wide, other: range(22, 999) };
const narrow = { tens: range(49, 60), other: range(46, 47) };

function read(rows: Rows) {
  const found = rows.length === 1 && /^(2|3|4|5|6|7|8|9)0 × ([1-9]\d{1,2})=□$/.exec(rows[0]);
  if (!found) return null;
  const digit = Number(found[1]);
  const other = Number(found[2]);
  const tens = Number(found[1] + "0");
  let partial = 0;
  for (let i = 0; i < digit; i++) partial += other;
  const product = `${partial}0`;
  return {
    features: { tens, other },
    widths: { characters: product.length * 10 + found[2].length },
    answer: wholeAnswer(product),
    steps: [
      `${tens} × ${other} = ${digit} × ${other} × 10`,
      `${digit} × ${other} × 10 = ${partial} × 10`,
      `${partial} × 10 = ${product}`,
      product,
    ].map(text => step(text)),
  };
}

function limitsOf(value: unknown): Range {
  if (value === null || typeof value !== "object" || !("min" in value) || !("max" in value) ||
      typeof value.min !== "number" || typeof value.max !== "number") {
    throw new TypeError("Expected numeric limits for the product reader");
  }
  return { min: value.min, max: value.max };
}

function edges(limits: Limits) {
  const tens = limitsOf(limits.tens);
  const other = limitsOf(limits.other);
  const within = allTens.filter(value => value >= tens.min && value <= tens.max);
  const first = within[0], last = within[within.length - 1];
  return {
    count: within.length * (other.max - other.min + 1),
    easiest: first === undefined ? [] : row(first, other.min),
    hardest: last === undefined ? [] : row(last, other.max),
  };
}

export const mulLineTensFirstRegistration: ShapeRegistration = {
  id: "mul.line-tens-first",
  working: "fractions",
  limits: { tens: rangeLimit(20, 90), other: rangeLimit(10, 999) },
  read,
  space: {
    count: limits => edges(limits).count,
    easiest: limits => edges(limits).easiest,
    hardest: limits => edges(limits).hardest,
    widest: limits => edges(limits).hardest,
  },
  cases: [{ name: "all whole tens", limits: wide }, { name: "two- and three-digit operands", limits: actual }],
  smallSpaces: [{
    name: "two tens and two other factors", limits: narrow,
    questions: [row(50, 46), row(60, 46), row(50, 47), row(60, 47)],
  }],
  witnesses: [
    { limit: "tens", limits: narrow, inside: row(60, 47), outside: row(70, 47) },
    { limit: "other", limits: narrow, inside: row(60, 47), outside: row(60, 48) },
  ],
  harder: [
    { name: "a larger whole-ten factor", easier: row(40, 88), harder: row(50, 88) },
    { name: "three digits on the right", easier: row(90, 99), harder: row(20, 100) },
  ],
  examples: [{
    name: "multiply the tens", rows: row(60, 124), answer: wholeAnswer("7440"),
    steps: ["60 × 124 = 6 × 124 × 10", "6 × 124 × 10 = 744 × 10", "744 × 10 = 7440", "7440"].map(text => step(text)),
  }],
  refusedLimits: [{
    name: "no whole-ten factor in range", raw: { ...wide, tens: range(21, 29) }, problem: "no question meets these limits",
  }],
  refusedRows: [
    { name: "whole tens on the right", rows: row(123, 60) },
    { name: "first factor with ones", rows: row(61, 123) },
    { name: "four digits on the right", rows: row(60, 1234) },
  ],
};
