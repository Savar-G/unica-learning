import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max = min) => ({ min, max });
const limits = { h: range(-2, 2), k: range(-3, 3), domainOffset: range(-2, 2) };
const seq = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
const sign = (n: number) => n > 0 ? `+${n}` : n < 0 ? String(n) : "";
const rows = (h: number, k: number, domainOffset: number): Rows => line(`y=(x${sign(-h)})^2${sign(k)} from x=${h + domainOffset - 1} to x=${h + domainOffset + 1}`);

function read(input: Rows) {
  const set = /^y=\(x([+-][12])?\)\^2([+-][1-3])? from x=(-?\d) to x=(-?\d)$/.exec(expressionIn(input) ?? "");
  if (!set) return null;
  const h = -Number(set[1] ?? 0) || 0, k = Number(set[2] ?? 0), left = Number(set[3]), right = Number(set[4]);
  const domainOffset = (right + left) / 2 - h;
  if (right - left !== 2 || Math.abs(domainOffset) > 2) return null;
  const yValues = seq(left, right).map(x => (x - h) * (x - h) + k).toSorted((a, b) => a - b);
  const value = `${yValues[0]}<=y<=${yValues.at(-1)}`;
  const answer: Answer = { parts: [{ name: "answer", kind: "exact-range", value }] };
  return { answer, features: { h, k, domainOffset }, widths: { answer: value.length },
    steps: [said(`Check the heights at ${left} and ${right} and at the vertex when it is in the interval.`), said(value)] };
}

const example = rows(2, -2, 2);
const worked = read(example)!;
export const parabolaRestrictedRangeFacts: ShapeRegistration = {
  id: "parabola.restricted-range", working: "parabola-rule",
  limits: { h: rangeLimit(-2, 2), k: rangeLimit(-3, 3), domainOffset: rangeLimit(-2, 2) },
  space: seq(-2, 2).flatMap(h => seq(-3, 3).flatMap(k => seq(-2, 2).map(domainOffset => rows(h, k, domainOffset)))),
  read,
  cases: [{ name: "closed domain with vertex inside or outside", limits }],
  smallSpaces: [{ name: "two adjacent heights", limits: { h: range(2), k: range(-2, -1), domainOffset: range(2) }, questions: [example, rows(2, -1, 2)] }],
  witnesses: [
    { limit: "h", limits: { ...limits, h: range(2) }, inside: example, outside: rows(1, -2, 2) },
    { limit: "k", limits: { ...limits, k: range(-2) }, inside: example, outside: rows(2, 0, 2) },
    { limit: "domainOffset", limits: { ...limits, domainOffset: range(2) }, inside: example, outside: rows(2, -2, 0) },
  ],
  harder: [{ name: "range outside the vertex", easier: rows(0, 0, 0), harder: example }],
  examples: [{ name: "vertex outside the given interval", rows: example, answer: worked.answer, steps: worked.steps }],
  refusedRows: [{ name: "reversed domain", rows: line("y=(x)^2 from x=3 to x=1") }],
  refusedLimits: [{ name: "interval outside the pool", raw: { ...limits, domainOffset: range(3) }, problem: "domainOffset must be from -2 to 2" }],
};
