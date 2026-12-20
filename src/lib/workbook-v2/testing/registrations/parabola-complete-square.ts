import { FULL_WIDTH_WIDE_ANSWER, type Answer } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const modes = ["odd", "scaled", "negative"] as const;
type Mode = typeof modes[number];
const range = (min: number, max = min) => ({ min, max });
const limits = { mode: "any", twiceX: range(-5, 5), constant: range(-5, 5) };
const seq = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const lead: Record<Mode, string> = { odd: "", scaled: "2", negative: "-" };
const slope: Record<Mode, number> = { odd: 1, scaled: 2, negative: -1 };
const power = (value: number) => value === 1 ? "+x" : value === -1 ? "-x" : value === 0 ? "" : (value > 0 ? "+" : "") + value + "x";
const offset = (value: number) => value < 0 ? String(value) : value > 0 ? "+" + value : "";
const rows = (mode: Mode, twiceX: number, constant: number): Rows =>
  line(`y=${lead[mode]}x^2${power(-slope[mode] * twiceX)}${offset(constant)}`);
const space = modes.flatMap(mode => seq(-5, 5).filter(twiceX => Math.abs(twiceX) % 2 === (mode === "odd" ? 1 : 0))
  .flatMap(twiceX => seq(-5, 5).map(constant => rows(mode, twiceX, constant))));

function format(n: number) {
  if (Number.isInteger(n)) return String(n);
  return Number.isInteger(2 * n) ? `${2 * n}/2` : `${4 * n}/4`;
}
const withSign = (n: number) => n === 0 ? "" : (n > 0 ? "+" : "") + format(n);

function read(input: Rows) {
  const prompt = expressionIn(input);
  const m = /^y=(2|-)?x\^2(?:([+-])([1-9]\d*)?x)?([+-]\d+)?$/.exec(prompt ?? "");
  if (!m || !space.some(row => row[0] === input[0])) return null;
  const mode = m[1] === "2" ? "scaled" : m[1] === "-" ? "negative" : "odd";
  const a = slope[mode], b = m[2] ? Number(m[2] + (m[3] ?? "1")) : 0, c = Number(m[4] ?? 0);
  const y = (x: number) => a * x * x + b * x + c;
  const twiceX = seq(-5, 5).find(x => y(x / 2 - 1) === y(x / 2 + 1));
  if (twiceX === undefined) return null;
  const h = twiceX / 2;
  const value = `y=${lead[mode]}(x${withSign(-h)})^2${withSign(y(h))}`;
  const answer: Answer = { parts: [{ name: "answer", kind: "vertex-equation", value }] };
  return { answer, features: { mode, twiceX, constant: c }, widths: { answer: value.length }, steps: [
    said(`After factoring out the leading coefficient, half the linear coefficient is ${format(-h)}. Its square is ${format(h * h)}.`),
    said(value),
  ] };
}
const example = rows("odd", -3, 1), worked = read(example)!;

export const completeSquareVertexFacts: ShapeRegistration = {
  id: "parabola.complete-square", working: "parabola-rule",
  templates: new Map([[FULL_WIDTH_WIDE_ANSWER, TEMPLATES.get(FULL_WIDTH_WIDE_ANSWER)!]]),
  limits: { mode: choiceLimit(modes, "any"), twiceX: rangeLimit(-5, 5), constant: rangeLimit(-5, 5) },
  space, read,
  cases: [{ name: "odd, positive nonmonic and negative leading terms", limits }],
  smallSpaces: [{ name: "two constants", limits: { mode: "odd", twiceX: range(-3), constant: range(1, 2) },
    questions: [example, rows("odd", -3, 2)] }],
  witnesses: [
    { limit: "mode", limits: { ...limits, mode: "odd" }, inside: example, outside: rows("scaled", -2, 1) },
    { limit: "twiceX", limits: { ...limits, twiceX: range(-3) }, inside: example, outside: rows("odd", 3, 1) },
    { limit: "constant", limits: { ...limits, constant: range(1) }, inside: example, outside: rows("odd", -3, 0) },
  ],
  harder: [{ name: "negative leading coefficient", easier: example, harder: rows("negative", -4, 3) }],
  examples: [{ name: "odd linear term gives an exact half shift", rows: example, answer: worked.answer, steps: worked.steps }],
  refusedRows: [{ name: "monic even coefficient outside this form", rows: line("y=x^2+4x+5") }],
  refusedLimits: [{ name: "odd coefficient cannot have even double shift", raw: { mode: "odd", twiceX: range(0), constant: range(0) }, problem: "no question meets these limits" }],
};
