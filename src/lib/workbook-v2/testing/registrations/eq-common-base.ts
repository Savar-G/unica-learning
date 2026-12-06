import { lowest } from "../fraction-facts";
import { choiceLimit, rangeLimit, step, type Rows, type ShapeRegistration } from "../shape-registration";

const power = (left: number, right: number): Rows => [`${left}^x = ${right}:□`];
const root = (left: number, right: number, degree: number): Rows =>
  [`${left}^x = ${degree === 2 ? `√(${right})` : `root(3, ${right})`}:□`];
const powers = [
  { prime: 2, values: [1, 2, 4, 8, 16, 32, 64, 128] },
  { prime: 3, values: [1, 3, 9, 27, 81, 243, 729] },
];
const all = { form: "any", solution: "any", rightExponent: { min: 1, max: 7 } };
const rootWhole = { ...all, form: "root", solution: "whole" };

// Independently read the printed questions by looking up both numbers in the same power table.
const facts = new Map<string, ReturnType<typeof fact>>();
function fact(rows: Rows, prime: number, leftExp: number, rightExp: number, rootIndex: number) {
  const [n, d] = lowest([BigInt(rightExp), BigInt(leftExp * rootIndex)]);
  const value = d === BigInt(1) ? String(n) : `${n}/${d}`;
  const right = rootIndex === 1 ? String(rightExp) : `${rightExp}/${rootIndex}`;
  const exponent = rootIndex === 1 ? right : `(${right})`;
  return {
    answer: { parts: [{ name: "x", kind: "quadratic-solutions" as const, value }] },
    features: { form: rootIndex === 1 ? "power" : "root", solution: d === BigInt(1) ? "whole" : "fraction", rightExponent: rightExp },
    widths: { characters: rows[0].length },
    steps: [
      step(`(${prime}^${leftExp})^x = ${prime}^${exponent}`),
      step(`${prime}^(${leftExp}x) = ${prime}^${exponent}`),
      step(`${leftExp}x = ${right}`),
      step(value),
    ],
  };
}

for (const { prime, values } of powers) {
  for (const left of [2, 3, 4]) {
    for (const [right, value] of values.entries()) {
      if (right >= 2) {
        const rows = power(values[left], value);
        facts.set(rows[0], fact(rows, prime, left, right, 1));
      }
      if (left <= 3 && right >= 1 && right <= 5) {
        for (const degree of [2, 3]) {
          const rows = root(values[left], value, degree);
          facts.set(rows[0], fact(rows, prime, left, right, degree));
        }
      }
    }
  }
}

const fractional = power(16, 32);
const rooted = root(27, 81, 3);
const example = (name: string, rows: Rows) => {
  const { answer, steps } = facts.get(rows[0])!;
  return { name, rows, answer, steps };
};

export const commonBaseEquationFacts: ShapeRegistration = {
  id: "eq.common-base",
  working: "common-base",
  limits: { form: choiceLimit(["power", "root"], "any"), solution: choiceLimit(["whole", "fraction"], "any"), rightExponent: rangeLimit(1, 7) },
  space: [...facts.keys()].map(row => [row]),
  read: rows => rows.length === 1 ? facts.get(rows[0]) ?? null : null,
  cases: [
    { name: "both forms", limits: all },
    { name: "integer right with a whole solution", limits: { ...all, form: "power", solution: "whole" } },
    { name: "integer right with a fractional solution", limits: { ...all, form: "power", solution: "fraction" } },
    { name: "radical right", limits: { ...all, form: "root" } },
  ],
  smallSpaces: [{ name: "whole solutions with a radical right", limits: rootWhole, questions: [root(4, 16, 2), root(9, 81, 2)] }],
  witnesses: [
    { limit: "form", limits: { ...all, form: "power" }, inside: fractional, outside: rooted },
    { limit: "solution", limits: { ...all, solution: "whole" }, inside: power(9, 81), outside: fractional },
    { limit: "rightExponent", limits: { ...all, rightExponent: { min: 5, max: 5 } }, inside: fractional, outside: rooted },
  ],
  harder: [{ name: "rewrite the cube root too", easier: fractional, harder: rooted }],
  examples: [example("integer right, improper answer", fractional), example("cube root on the right", rooted)],
  refusedLimits: [
    { name: "unsupported right-hand side", raw: { ...all, form: "linear" }, problem: 'form must be "power" or "root" or "any"' },
  ],
  refusedRows: [
    { name: "mixed prime factors", rows: power(18, 81) },
    { name: "bases disagree", rows: root(8, 27, 2) },
    { name: "root of degree four", rows: ["4^x = root(4, 16):□"] },
  ],
};
