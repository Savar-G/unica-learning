import fc from "fast-check";
import { said } from "../fraction-facts";
import type { Rows, ShapeRegistration } from "../shape-registration";

export const triples = [
  { source: "1/2, 1/3, 1/4", target: 12 },
  { source: "1/3, 5/8, 3/10", target: 120 },
  { source: "1/5, 2/7, 3/11", target: 385 },
  { source: "2/3, 5/9, 7/12", target: 36 },
  { source: "3/4, 5/6, 8/9", target: 36 },
  { source: "5/16, 7/17, 11/19", target: 5168 },
  { source: "6/11, 7/13, 8/17", target: 2431 },
  { source: "7/12, 5/17, 8/19", target: 3876 },
  { source: "8/11, 9/13, 10/17", target: 2431 },
];
const row = (source: string, target: number): Rows => source.split(", ").map(operand => operand + "=□/" + target);
const all = triples.map(({ source }) => source);
const every = triples.map(({ source, target }) => row(source, target));

function commonFactor(a: number, b: number): number {
  return b === 0 ? a : commonFactor(b, a % b);
}

function read(rows: Rows) {
  const match = rows.map(line => /^([1-9]\d?)\/([1-9]\d?)=□\/([1-9]\d{0,3})$/.exec(line));
  const [a, b, c] = match;
  if (match.length !== 3 || !a || !b || !c || a[3] !== b[3] || b[3] !== c[3]) return null;
  const operands = [a, b, c].map(found => ({ num: Number(found[1]), den: Number(found[2]) }));
  const denominators = operands.map(operand => operand.den);
  const target = denominators.reduce((left, right) => left * right / commonFactor(left, right));
  if (String(target) !== a[3] || denominators.every(den => den === denominators[0]) ||
      operands.some(({ num, den }) => den < 2 || den > 20 || num >= den)) return null;
  const parts = operands.map(({ num, den }, i) => ({
    name: "blank-" + (i + 1), kind: "whole-number" as const,
    value: String(num * target / den),
  }));
  const steps = operands.flatMap(({ num, den }, i) => [
    num + " × " + target / den + " = " + parts[i].value,
    num + "/" + den + " = " + parts[i].value + "/" + target,
  ]);
  return {
    features: { triples: operands.map(({ num, den }) => num + "/" + den).join(", ") },
    widths: { characters: Math.max(String(target).length, ...operands.map(({ num, den }) => (num + "/" + den).length)) },
    answer: { parts },
    steps: [...steps, parts.map(part => part.value).join(", ")].map(said),
  };
}

export const fracRewriteThreeRegistration: ShapeRegistration = {
  id: "frac.rewrite-three",
  working: "fractions",
  limits: {
    triples: {
      values: fc.subarray(all, { minLength: 1 }),
      allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
      widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
      bad: [undefined, [], ["1/2, 1/2, 1/2"], ["1/3, 2/3"], [all[1], all[0]]],
    },
  },
  read,
  space: every,
  cases: [{ name: "three equivalent fractions", limits: { triples: all } }],
  smallSpaces: [{ name: "two triples", limits: { triples: all.slice(0, 2) }, questions: every.slice(0, 2) }],
  harder: [{ name: "four-digit common denominator", easier: every[0], harder: every[5] }],
  witnesses: [{ limit: "triples", limits: { triples: all.slice(0, 1) }, inside: every[0], outside: every[1] }],
  examples: every.map(rows => {
    const found = read(rows)!;
    return { name: found.features.triples, rows, answer: found.answer, steps: found.steps };
  }),
  refusedLimits: [{ name: "not three proper fractions", raw: { triples: ["3/2, 1/3, 1/4"] }, problem: "triples must be sorted, distinct sets of three proper fractions with a shared denominator up to 9999" }],
  refusedRows: [
    { name: "shared but larger denominator", rows: row(all[0], 24) },
    { name: "changed third denominator", rows: ["1/2=□/12", "1/3=□/12", "1/4=□/24"] },
    { name: "missing third fraction", rows: every[0].slice(0, 2) },
  ],
};
