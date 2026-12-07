import fc from "fast-check";
import type { Answer } from "../../contract";
import { said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

interface Fixture { x: string; y: string; det: string; xTop: string; yTop: string }
const fixtures = new Map<string, Fixture>();
function record(system: string, x: number | string, y: number | string, det: number | string, xTop: number, yTop: number) {
  fixtures.set(system, { x: String(x), y: String(y), det: String(det), xTop: String(xTop), yTop: String(yTop) });
}
for (const x of [-3, -2, -1, 0, 1, 2, 3]) {
  for (const y of [-3, -2, -1, 0, 1, 2, 3]) {
    record(`2x+y=${2*x+y}; x-2y=${x-2*y}`, x, y, -5, -5*x, -5*y);
  }
}
for (const y of [-3, -2, -1, 0, 1, 2, 3]) {
  record(`x=y+1; x+y=${2*y+1}`, y+1, y, 2, 2*(y+1), 2*y);
}
const basic = "2x+y=5; x-2y=0";
const fractional = "2x+y=2; x-2y=0";
const decimal = "0.5x+y=2; x-y=-2";
const grouped = "(1/2)(x+y)=2; x-y=2";
record(fractional, "4/5", "2/5", -5, -4, -2);
record(decimal, 0, 2, "-1 1/2", 0, -3);
record(grouped, 3, 1, -1, -3, -1);
const key = ({ x, y }: Fixture): Answer => ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] });
const wrap = (n: string) => n.startsWith("-") ? `(${n})` : n;
const work = (f: Fixture) => [
  `${wrap(f.xTop)} ÷ ${wrap(f.det)} = ${f.x}`,
  `${wrap(f.yTop)} ÷ ${wrap(f.det)} = ${f.y}`,
  key(f).parts[0].value,
].map(said);
const rows = (system: string) => [`${system}:□`];
const all = [...fixtures.keys()].sort();
// These variants remain valid when the harness changes a sign or drops a coefficient.
record("x+y=2; x-2y=0", "1 1/3", "2/3", -3, -4, -2);
record("-2x+y=2; x-2y=0", "-1 1/3", "-2/3", 3, -4, -2);
record("2x-y=2; x-2y=0", "1 1/3", "2/3", -3, -4, -2);
record("-0.5x+y=2; x-y=-2", 0, 2, "-1/2", 0, -1);
record("0.5x-y=2; x-y=-2", -8, -6, "1/2", -4, -3);
record("-(1/2)(x+y)=2; x-y=2", -1, -3, 1, -1, -3);
record("x+y=5; x-2y=0", "3 1/3", "1 2/3", -3, -10, -5);
record("-2x+y=5; x-2y=0", "-3 1/3", "-1 2/3", 3, -10, -5);
record("2x-y=5; x-2y=0", "3 1/3", "1 2/3", -3, -10, -5);
const named = [basic, fractional, decimal, grouped];
const limits = (systems: readonly string[]) => ({ systems: [...systems].sort() });
const rule: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 25 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [4], [basic, basic], [basic, grouped], ["x+y=2; 2x+2y=4"]],
};

export const twoVariableSystemFacts: ShapeRegistration = {
  id: "sys2.two-variable",
  working: "signed-expressions",
  limits: { systems: rule },
  read(printed) {
    const text = printed.length === 1 ? printed[0] : undefined;
    if (!text?.endsWith(":□")) return null;
    const system = text.slice(0, -2), fixture = fixtures.get(system);
    if (!fixture) return null;
    const answer = key(fixture);
    return {
      answer,
      features: { systems: system },
      widths: { characters: Math.max(system.length, answer.parts[0].value.length) },
      steps: work(fixture),
    };
  },
  space: all.map(rows),
  cases: [{ name: "linear systems with exact pairs", limits: limits(named) }],
  smallSpaces: [{ name: "one integer and one fractional answer", limits: limits([basic, fractional]), questions: [rows(basic), rows(fractional)] }],
  witnesses: [{ limit: "systems", limits: limits([basic]), inside: rows(basic), outside: rows(grouped) }],
  harder: [{ name: "clear a fractional scalar", easier: rows(basic), harder: rows(grouped) }],
  examples: [fractional, decimal, grouped].map(system => {
    const sample = fixtures.get(system)!;
    return { name: system, rows: rows(system), answer: key(sample), steps: work(sample) };
  }),
  refusedLimits: [{
    name: "coincident equations", raw: limits(["x+y=2; 2x+2y=4"]),
    problem: "systems contains an invalid pair of equations or a pair without a unique solution",
  }],
  refusedRows: [
    { name: "coincident equations", rows: rows("x+y=2; 2x+2y=4") },
    { name: "parallel equations", rows: rows("x+y=2; 2x+2y=5") },
    { name: "nonlinear term", rows: rows("xy=2; x+y=3") },
  ],
};
