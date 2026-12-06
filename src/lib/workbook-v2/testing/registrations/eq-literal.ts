import fc from "fast-check";
import type { Answer } from "../../contract";
import { said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

interface Fixture { value: string; printed: string }
const fixtures = new Map<string, Fixture>();
const offset = "x+c=a";
const division = "(x-b)/3=8";
const letterDivision = "x/4=c";
const multiplier = "7x-c=b";
const cancellation = "x+c=c";
for (const n of [2, 3, 4, 6, 7]) {
  for (const c of [2, 3, 5, 7, 8]) {
    fixtures.set(`x/${n}=${c}`, { value: String(n * c), printed: `x/${n} = ${c}` });
  }
  fixtures.set(`x/${n}=c`, { value: `${n}c`, printed: `x/${n} = c` });
  fixtures.set(`${n}x-c=b`, { value: `(b+c)/${n}`, printed: `${n}x - c = b` });
  fixtures.set(`${n}x+c=b`, { value: `(b-c)/${n}`, printed: `${n}x + c = b` });
}
fixtures.set(offset, { value: "a-c", printed: "x + c = a" });
fixtures.set("x-c=a", { value: "a+c", printed: "x - c = a" });
fixtures.set(cancellation, { value: "0", printed: "x + c = c" });
fixtures.set("x-c=c", { value: "2c", printed: "x - c = c" });
fixtures.set(division, { value: "b+24", printed: "(x - b)/3 = 8" });
fixtures.set("(x+b)/3=8", { value: "-b+24", printed: "(x + b)/3 = 8" });
// Every offset equation with letters on both sides: x + o = r and x - o = r. Collected in the order a, b, c.
const collected = (coefficients: Record<string, number>) => ["a", "b", "c"].filter(label => coefficients[label]).map((label, i) => {
  const size = Math.abs(coefficients[label]);
  return (coefficients[label] < 0 ? "-" : i > 0 ? "+" : "") + (size === 1 ? "" : String(size)) + label;
}).join("") || "0";
for (const o of ["a", "b", "c"]) for (const r of ["a", "b", "c"]) {
  for (const [sign, step] of [["+", -1], ["-", 1]] as const) {
    const coefficients: Record<string, number> = {};
    coefficients[r] = (coefficients[r] ?? 0) + 1;
    coefficients[o] = (coefficients[o] ?? 0) + step;
    fixtures.set(`x${sign}${o}=${r}`, { value: collected(coefficients), printed: `x ${sign} ${o} = ${r}` });
  }
}
const all = [...fixtures.keys()];
const line = (equation: string) => [`${fixtures.get(equation)?.printed ?? equation}, x=□`];
const limits = (equations: readonly string[]) => ({ equations: [...equations] });
const rule: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 20 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])] : [],
  bad: [undefined, null, [], [3], [offset, offset], ["x+c=xy"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "x", kind: "simplified-expression", value }] });

function evidence(equation: string, { value, printed }: Fixture) {
  return { answer: key(value), features: { equations: equation }, widths: { characters: Math.max(printed.length + 3, value.length) },
    steps: [`${equation}, x = ${value}`, value].map(said) };
}
export const literalEquationFacts: ShapeRegistration = {
  id: "eq.literal",
  working: "literal-equations",
  limits: { equations: rule },
  read(rows) {
    const ink = rows.length === 1 && rows[0].endsWith(", x=□") ? rows[0].slice(0, -5) : null;
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const question = ink.replaceAll("−", "-").replaceAll("⁄", "/").replace(/\s+/g, "");
    const equation = question;
    const fixture = fixtures.get(equation);
    return fixture ? evidence(equation, fixture) : null;
  },
  space: all.map(line),
  cases: [{ name: "offset, division, and a coefficient", limits: limits([offset, division, letterDivision, multiplier, cancellation]) }],
  smallSpaces: [{ name: "one symbolic step", limits: limits([offset, cancellation]), questions: [line(offset), line(cancellation)] }],
  witnesses: [{ limit: "equations", limits: limits([offset]), inside: line(offset), outside: line(multiplier) }],
  harder: [{ name: "isolate the term in x before dividing", easier: line(offset), harder: line(multiplier) }],
  examples: [offset, division, letterDivision, multiplier, cancellation].map(equation => ({
    name: equation, rows: line(equation), ...evidence(equation, fixtures.get(equation)!),
  })),
  refusedLimits: [
    { name: "unsupported variable", raw: limits(["x+d=a"]), problem: "equations must be distinct and use an offset, a divisor, or a multiplier with an offset" },
  ],
  refusedRows: [
    { name: "no request for x", rows: ["x + c = a=□"] },
    { name: "request after the box", rows: ["x + c = a, x□"] },
    { name: "no unknown", rows: line("b + c = a") },
    { name: "unsupported variable", rows: line("x + d = a") },
  ],
};
