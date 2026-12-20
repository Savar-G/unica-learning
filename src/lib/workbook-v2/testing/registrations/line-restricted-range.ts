import { FULL_WIDTH_MATH, type Answer } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max = min) => ({ min, max });
const seq = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const limits = { slope: range(-3, 3), start: range(-3, 1), intercept: range(-2, 3) };
const slopeText = (slope: number) => slope === -1 ? "-" : slope === 1 ? "" : String(slope);
const signed = (n: number) => n > 0 ? `+${n}` : n < 0 ? String(n) : "";
const rows = (slope: number, start: number, intercept: number): Rows =>
  line(`y=${slopeText(slope)}x${signed(intercept)}; ${start}<=x<=${start + 3}`);
const space = seq(-3, 3).filter(slope => slope !== 0)
  .flatMap(slope => seq(-3, 1).flatMap(start => seq(-2, 3).map(intercept => rows(slope, start, intercept))));

function read(input: Rows) {
  const printed = expressionIn(input);
  if (!printed || !space.some(row => row[0] === input[0])) return null;
  const [rule, domain] = printed.slice(2).split("; ");
  const [lead, tail] = rule.split("x");
  const slope = lead === "" ? 1 : lead === "-" ? -1 : Number(lead);
  const intercept = Number(tail);
  const [start, end] = domain.split("<=x<=").map(Number);
  const y = seq(start, end).map(x => slope * x + intercept);
  const value = `${Math.min(...y)}<=y<=${Math.max(...y)}`;
  const answer: Answer = { parts: [{ kind: "exact-range", name: "answer", value }] };
  return { answer, features: { slope, start, intercept }, widths: { width: 100 * value.length + printed.length },
    steps: [said(`The end values of y are ${y[0]} and ${y.at(-1)}.`), said(value)] };
}
const example = rows(-3, -2, 1), worked = read(example)!;

export const lineRestrictedRangeFacts: ShapeRegistration = {
  id: "line.restricted-range", working: "parabola-rule",
  templates: new Map([[FULL_WIDTH_MATH, TEMPLATES.get(FULL_WIDTH_MATH)!]]),
  limits: { slope: rangeLimit(-3, 3), start: rangeLimit(-3, 1), intercept: rangeLimit(-2, 3) },
  space, read,
  cases: [{ name: "positive and negative slopes", limits }],
  smallSpaces: [{ name: "two intercepts with the same slope and domain", limits: { slope: range(-3), start: range(-2), intercept: range(0, 1) },
    questions: [rows(-3, -2, 0), example] }],
  witnesses: [
    { limit: "slope", limits: { ...limits, slope: range(-3) }, inside: example, outside: rows(1, -2, 1) },
    { limit: "start", limits: { ...limits, start: range(-2) }, inside: example, outside: rows(-3, -1, 1) },
    { limit: "intercept", limits: { ...limits, intercept: range(1) }, inside: example, outside: rows(-3, -2, 0) },
  ],
  harder: [{ name: "higher coefficient magnitude", easier: rows(1, 0, 0), harder: example }],
  examples: [{ name: "negative slope reverses the endpoints", rows: example, answer: worked.answer, steps: worked.steps }],
  refusedRows: [{ name: "domain with the wrong span", rows: line("y=x from x=0 to x=4") }],
  refusedLimits: [{ name: "horizontal line outside this practice", raw: { ...limits, slope: range(0) }, problem: "no question meets these limits" }],
};
