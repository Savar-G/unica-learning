import { choiceLimit, isInside, oftenWide, rangeLimit, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";
import { mulColumnTwoDigitRegistration } from "./mul-column-two-digit";

const range = (min: number, max: number) => ({ min, max });
const row = (a: number, b: number): Rows => [String(a), `×${b}`];
const open = {
  a: range(10, 99), b: range(10, 99),
  onesRowCarries: range(0, 2), tensRowCarries: range(0, 2), addingRowsCarries: range(0, 3),
  order: "consecutive",
};
const fixed = { ...open, a: range(40, 40), b: range(13, 16) };
const withGaps = { ...open, a: range(47, 47), b: range(12, 24), onesRowCarries: range(2, 2), order: "legal-increasing" };
const include = (min: number, max: number) => oftenWide(rangeLimit(min, max), range(min, max));
const source = mulColumnTwoDigitRegistration;
const allRows = Array.from({ length: 90 }, (_, a) => Array.from({ length: 90 }, (_, b) => row(a + 10, b + 10))).flat();

function read(rows: Rows) {
  if (!/^[1-9]\d$/.test(rows[0] ?? "")) return null;
  const printed = source.read(rows);
  if (!printed) return null;
  const { a, b, onesRowCarries, tensRowCarries, addingRowsCarries } = printed.features;
  return { ...printed, features: { a, b, onesRowCarries, tensRowCarries, addingRowsCarries, order: "consecutive" } };
}

const facts = allRows.map(read);
const factsByRows = new Map(allRows.map((rows, i) => [JSON.stringify(rows), facts[i]]));
const factOf = (rows: Rows) => factsByRows.get(JSON.stringify(rows));
const largest = new WeakMap<Limits, number>();

function rowCapacity(limits: Limits): number {
  const stored = largest.get(limits);
  if (stored !== undefined) return stored;
  let maximum = 0, length = 0, priorA: unknown, priorB: unknown;
  for (const printed of facts) {
    if (!printed || !isInside(mulColumnLadderRegistration, printed, limits)) continue;
    const { a, b } = printed.features;
    const after = a === priorA && (limits.order !== "consecutive" ||
      (typeof b === "number" && typeof priorB === "number" && b === priorB + 1));
    length = after ? length + 1 : 1;
    maximum = Math.max(maximum, length);
    priorA = a;
    priorB = b;
  }
  largest.set(limits, maximum);
  return maximum;
}

export const mulColumnLadderRegistration: ShapeRegistration = {
  id: "mul.column-ladder",
  working: "columns",
  limits: {
    a: include(10, 99), b: include(10, 99),
    onesRowCarries: rangeLimit(0, 2), tensRowCarries: rangeLimit(0, 2), addingRowsCarries: rangeLimit(0, 3),
    order: { ...choiceLimit(["consecutive"], "legal-increasing"), allows: () => true, printsOnly: true },
  },
  read,
  ordered: {
    asked: () => true,
    lengths: (_count, limits) => [1, 2, 6, 8].filter(items => items <= rowCapacity(limits)),
    capacity: rowCapacity,
    next(rows, limits: Limits) {
      const parsed = factOf(rows);
      const { a, b } = parsed?.features ?? {};
      if (typeof a !== "number" || typeof b !== "number") return null;
      for (let next = b + 1; next <= 99; next++) {
        const printed = factOf(row(a, next));
        if (printed && isInside(mulColumnLadderRegistration, printed, limits)) return row(a, next);
        if (limits.order === "consecutive") return null;
      }
      return null;
    },
  },
  space: allRows,
  cases: [
    { name: "consecutive multipliers", limits: open },
    { name: "increasing valid multipliers", limits: { ...open, order: "legal-increasing" } },
    { name: "fixed first factor with gaps", limits: withGaps },
  ],
  smallSpaces: [{
    name: "one base and four multipliers", limits: fixed, questions: [row(40, 13), row(40, 14), row(40, 15), row(40, 16)],
  }],
  witnesses: [
    { limit: "a", limits: fixed, inside: row(40, 13), outside: row(41, 13) },
    { limit: "b", limits: fixed, inside: row(40, 13), outside: row(40, 12) },
    { limit: "onesRowCarries", limits: { ...open, onesRowCarries: range(2, 2) }, inside: row(47, 86), outside: row(47, 80) },
    { limit: "tensRowCarries", limits: { ...open, tensRowCarries: range(2, 2) }, inside: row(47, 86), outside: row(47, 16) },
    { limit: "addingRowsCarries", limits: { ...open, addingRowsCarries: range(2, 2) }, inside: row(47, 86), outside: row(47, 80) },
  ],
  harder: source.harder,
  examples: source.examples.filter(example => example.rows[0].length === 2),
  refusedLimits: [{
    name: "carry required in a zero row",
    raw: { ...open, a: range(40, 40), b: range(10, 10), onesRowCarries: range(1, 2) },
    problem: "no question meets these limits",
  }],
  refusedRows: [...source.refusedRows, { name: "three-digit multiplicand", rows: row(123, 22) }],
};
