import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type LargeSpace, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";

// Complex numbers added, subtracted, multiplied and divided, read the way a child reads them. The space is counted and
// compared cell by cell: a kind of question and the size of its largest number.
type Operation = "add" | "subtract" | "multiply" | "divide";
const OPERATIONS: readonly Operation[] = ["add", "subtract", "multiply", "divide"];
const SIGNS: Record<Operation, string> = { add: " + ", subtract: " - ", multiply: " × ", divide: "/" };
const values = [-9, -8, -7, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7, 8, 9];

const imaginary = (n: number) => (n === 1 ? "i" : n === -1 ? "-i" : `${n}i`);
const number = (re: number, im: number) => `(${re}${im < 0 ? "-" : "+"}${imaginary(Math.abs(im))})`;
const textOf = (op: Operation, a: number, b: number, c: number, d: number) => `${number(a, b)}${SIGNS[op]}${number(c, d)}`;
/** The answer as a child writes it: a part that is 0 is left out. */
function written(re: number, im: number): string {
  if (im === 0) return String(re);
  return (re === 0 ? "" : String(re)) + (im < 0 ? "-" : re === 0 ? "" : "+") + imaginary(Math.abs(im));
}
const signed = (n: number, letters: string) => (n < 0 ? "-" : "+") + (Math.abs(n) === 1 && letters ? "" : Math.abs(n)) + letters;
const start = (text: string) => text.replace(/^\+/, "");

/** The whole answer, or null: a part of 0 spoils all but a division, and a division must come out whole. */
function outcome(op: Operation, a: number, b: number, c: number, d: number): [number, number] | null {
  if (op === "divide") {
    if (Math.abs(c) > 5 || Math.abs(d) > 5 || c * c + d * d > 26) return null;
    for (let p = -13; p <= 13; p++) for (let q = -13; q <= 13; q++) if (p * c - q * d === a && p * d + q * c === b) return [p, q];
    return null;
  }
  const [re, im] = op === "add" ? [a + c, b + d] : op === "subtract" ? [a - c, b - d] : [a * c - b * d, b * c + a * d];
  return re !== 0 && im !== 0 ? [re, im] : null;
}

function stepsOf(op: Operation, a: number, b: number, c: number, d: number, answer: string): string[] {
  const text = textOf(op, a, b, c, d);
  if (op === "add" || op === "subtract") {
    const sign = op === "add" ? 1 : -1;
    const sum = start(`${a}${signed(sign * c, "")}${signed(b, "i")}${signed(sign * d, "i")}`);
    return [`${text} = ${sum}`, `${sum} = ${answer}`];
  }
  if (op === "multiply") {
    const sum = start(`${a * c}${signed(a * d, "i")}${signed(b * c, "i")}${signed(b * d, "i^2")}`);
    return [`${text} = ${sum}`, `${sum} = ${answer}`];
  }
  const [top, over] = [written(a * c + b * d, b * c - a * d), c * c + d * d];
  const whole = top.includes("i") ? `(${top})` : top;
  const product = `${number(a, b)}${number(c, -d)}/(${number(c, d)}${number(c, -d)})`;
  return [`${text} = ${product}`, `${product} = ${whole}/${over}`, `${whole}/${over} = ${answer}`];
}

const FACE = /^\((-?\d)([+-])(\d?)i\)( \+ | - | × |\/)\((-?\d)([+-])(\d?)i\)$/;
const OPERATION_OF: Record<string, Operation> = { " + ": "add", " - ": "subtract", " × ": "multiply", "/": "divide" };
function parse(text: string) {
  const found = FACE.exec(text);
  if (!found) return null;
  const size = (digits: string) => (digits === "" ? 1 : Number(digits));
  const [a, c] = [Number(found[1]), Number(found[5])];
  const [b, d] = [(found[2] === "-" ? -1 : 1) * size(found[3]), (found[6] === "-" ? -1 : 1) * size(found[7])];
  if (!a || !b || !c || !d) return null;
  return { op: OPERATION_OF[found[4]], a, b, c, d };
}

function read(rows: Rows) {
  const text = expressionIn(rows);
  const asked = text === null ? null : parse(text);
  const parts = asked && outcome(asked.op, asked.a, asked.b, asked.c, asked.d);
  if (!asked || !parts || text !== textOf(asked.op, asked.a, asked.b, asked.c, asked.d)) return null;
  const value = written(parts[0], parts[1]);
  const answer: Answer = { parts: [{ name: "answer", kind: "complex-number", value }] };
  const size = Math.max(...[asked.a, asked.b, asked.c, asked.d].map(Math.abs));
  return {
    answer, features: { operation: asked.op === "divide" ? "divide" : "arithmetic", size },
    widths: { characters: Math.max(text!.length, value.length) },
    steps: [...stepsOf(asked.op, asked.a, asked.b, asked.c, asked.d, value), value].map(said),
  };
}

// The count, the easiest, the hardest and the widest question of each cell.
interface Cell { count: number; first: Rows | null; widest: Rows | null; width: number }
const cells = new Map<string, Cell>();
function cell(op: Operation, size: number): Cell {
  if (cells.size === 0) {
    for (const o of OPERATIONS) for (let s = 1; s <= 9; s++) cells.set(`${o}${s}`, { count: 0, first: null, widest: null, width: 0 });
    for (const o of OPERATIONS) for (const a of values) for (const b of values) for (const c of values) for (const d of values) {
      const parts = outcome(o, a, b, c, d);
      if (!parts) continue;
      const here = cells.get(`${o}${Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d))}`)!;
      const text = textOf(o, a, b, c, d), width = Math.max(text.length, written(parts[0], parts[1]).length);
      here.count++;
      here.first ??= line(text);
      if (width > here.width) [here.width, here.widest] = [width, line(text)];
    }
  }
  return cells.get(`${op}${size}`)!;
}
const included = (limits: Limits): Operation[] => (limits.operation === "divide" ? ["divide"] : limits.operation === "arithmetic" ? ["add", "subtract", "multiply"] : [...OPERATIONS]);
function inside(limits: Limits) {
  const { min, max } = limits.size as { min: number; max: number };
  return included(limits).flatMap(op => Array.from({ length: max - min + 1 }, (_, i) => ({ op, size: min + i, ...cell(op, min + i) }))).filter(one => one.count > 0);
}
const rows = (op: Operation, a: number, b: number, c: number, d: number): Rows => line(textOf(op, a, b, c, d));
/** Every sum and difference of numbers of size one: a whole answer with a real and an imaginary part. */
const SIZE_ONE = [
  ["add", 1, 1, 1, 1], ["add", 1, -1, 1, -1], ["add", -1, 1, -1, 1], ["add", -1, -1, -1, -1],
  ["subtract", 1, 1, -1, -1], ["subtract", 1, -1, -1, 1], ["subtract", -1, 1, 1, -1], ["subtract", -1, -1, 1, 1],
] as const;
const space: LargeSpace = {
  count: limits => inside(limits).reduce((n, one) => n + one.count, 0),
  // The order of difficulty: the kinds of question in order, and then the size.
  easiest: limits => inside(limits).sort((x, y) => OPERATIONS.indexOf(x.op) * 100 + x.size - OPERATIONS.indexOf(y.op) * 100 - y.size)[0].first!,
  hardest: limits => inside(limits).sort((x, y) => OPERATIONS.indexOf(y.op) * 100 + y.size - OPERATIONS.indexOf(x.op) * 100 - x.size)[0].first!,
  widest: limits => inside(limits).reduce((most, one) => (one.width > most.width ? one : most)).widest!,
  listed: [
    ...SIZE_ONE.map(([op, a, b, c, d]) => rows(op, a, b, c, d)),
    rows("divide", 5, 5, 1, -2), rows("divide", 2, 4, 1, 2),
  ],
};
const all = { operation: "any", size: { min: 1, max: 9 } };
const example = (name: string, found: Rows) => ({ name, rows: found, answer: read(found)!.answer, steps: read(found)!.steps });

export const complexOperationsFacts: ShapeRegistration = {
  id: "complex.operations",
  working: "complex-arithmetic",
  limits: { operation: choiceLimit(["arithmetic", "divide"], "any"), size: rangeLimit(1, 9) },
  read,
  space,
  cases: [
    { name: "every kind", limits: all },
    { name: "sums, differences and products", limits: { operation: "arithmetic", size: { min: 1, max: 9 } } },
    { name: "small numbers", limits: { operation: "arithmetic", size: { min: 2, max: 4 } } },
    { name: "divisions", limits: { operation: "divide", size: { min: 1, max: 9 } } },
  ],
  smallSpaces: [
    {
      name: "numbers of size one, sums and differences",
      limits: { operation: "arithmetic", size: { min: 1, max: 1 } },
      questions: SIZE_ONE.map(([op, a, b, c, d]) => rows(op, a, b, c, d)),
    },
  ],
  witnesses: [
    { limit: "operation", limits: { ...all, operation: "arithmetic" }, inside: rows("add", 2, 3, 1, 2), outside: rows("divide", 5, 5, 1, -2) },
    { limit: "size", limits: { ...all, size: { min: 2, max: 4 } }, inside: rows("add", 2, 3, 1, 2), outside: rows("add", 9, 9, 9, 8) },
  ],
  harder: [{ name: "dividing is harder than adding", easier: rows("add", 2, 3, 1, 2), harder: rows("divide", 5, 5, 1, -2) }],
  examples: [
    example("a sum", rows("add", 3, 4, -2, 5)),
    example("a product", rows("multiply", 3, 4, -2, 5)),
    example("a division", rows("divide", 5, 5, 1, -2)),
  ],
  refusedLimits: [{ name: "a size of zero", raw: { ...all, size: { min: 0, max: 3 } }, problem: "size must be from 1 to 9" }],
  refusedRows: [
    { name: "a sum with nothing imaginary left", rows: line("(2+3i) + (-2+5i)") },
    { name: "a division with fractions", rows: line("(2+3i)/(1+2i)") },
    { name: "the older product by i", rows: line("(2+3i) × i") },
  ],
};
