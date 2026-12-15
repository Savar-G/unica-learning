import fc from "fast-check";
import { WORKED_SYSTEMS, type Answer } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { lowest, said } from "../fraction-facts";
import { simplestOf } from "../../shapes/fraction-read";
import type { ShapeRegistration } from "../shape-registration";

const samples: { equations: string[]; values: string[]; elimination: string[] }[] = [];
for (const x of [-3, -2, -1, 0, 1, 2, 3]) {
  for (const y of [-3, -2, -1, 0, 1, 2, 3]) {
    samples.push({ equations: [`x+2y=${x + 2 * y}`, `y=${y}`], values: [String(x), String(y)], elimination: [] });
  }
}
export const threeEquations = ["x+y+z=6", "x-y+z=4", "x+y-z=2"];
export const fourEquations = ["x+y+z+w=10", "y+z+w=9", "z+w=7", "2w=8"];
const pivotEquations = ["y=1", "2x+y=2"];
samples.push(
  { equations: threeEquations, values: ["3", "1", "2"], elimination: ["Eliminate x: -2y=-2", "Eliminate x: -2z=-4"] },
  { equations: fourEquations, values: ["1", "2", "3", "4"], elimination: [] },
  { equations: ["98x+2y=-97", "2y=1"], values: ["-1", "1/2"], elimination: [] },
);
const vars = ["x", "y", "z", "w"];
function rows(equations: readonly string[]) {
  const blank = (i: number) => `${vars[i]}=□`;
  return [...equations, blank(0) + blank(1), ...(equations.length > 2 ? [blank(2) + (equations.length === 4 ? blank(3) : "")] : [])];
}
const all = samples.map(sample => sample.equations);
// This example checks a zero leading coefficient that requires switching pivot rows.
samples.push({ equations: pivotEquations, values: ["1/2", "1"], elimination: [] });
const twoUnknowns = all.filter(equations => equations.length === 2);
const entries = new Map(samples.map(sample => [JSON.stringify(rows(sample.equations)), sample]));
// A few edits made by the harness give another valid system. Use exact row reduction
// here so the fixture reader can check the alternate printed values too.
function readAltered(printed: readonly string[]) {
  const equations = printed.filter(row => !row.includes("□"));
  const size = equations.length;
  if (size < 2 || size > 4 || JSON.stringify(rows(equations)) !== JSON.stringify(printed)) return null;
  const matrix: bigint[][] = [];
  for (const equation of equations) {
    const match = /^(-?(?:0|[1-9]\d?)?[xyzw](?:[+-](?:0|[1-9]\d?)?[xyzw])*)=(-?(?:0|[1-9]\d{0,3})(?:\.\d{1,3})?)$/.exec(equation);
    if (!match) return null;
    const terms = match[1].match(/[+-]?(?:0|[1-9]\d?)?[xyzw]/g) ?? [];
    // The expanded three-equation notation admits a written zero coefficient.
    // The two- and four-equation forms omit it.
    if (size !== 3 && terms.some(term => /^[+-]?0/.test(term))) return null;
    const letters = terms.map(term => term.at(-1));
    if (new Set(letters).size !== terms.length || letters.some(letter => !vars.slice(0, size).includes(letter ?? ""))) return null;
    const value = (name: string) => {
      const term = terms.find(term => term.endsWith(name));
      const scalar = term?.slice(0, -1);
      return !term ? BigInt(0) : scalar === "-" ? BigInt(-1) : scalar === "+" || scalar === "" ? BigInt(1) : BigInt(scalar ?? 1);
    };
    const [whole, decimals = ""] = match[2].split(".");
    if (decimals && (size !== 2 || Math.abs(Number(whole)) > 99)) return null;
    const denominator = BigInt(10) ** BigInt(decimals.length);
    matrix.push([...vars.slice(0, size).map(name => value(name) * denominator), BigInt(whole + decimals)]);
  }
  for (let i = 0; i < size; i++) {
    const pivot = matrix.findIndex((row, r) => r >= i && row[i] !== BigInt(0));
    if (pivot < 0) return null;
    [matrix[i], matrix[pivot]] = [matrix[pivot], matrix[i]];
    for (const [r, row] of matrix.entries()) {
      if (r === i || row[i] === BigInt(0)) continue;
      const factor = row[i];
      matrix[r] = row.map((value, j) => value * matrix[i][i] - factor * matrix[i][j]);
    }
  }
  const values = matrix.map((row, i) => {
    const [top, bottom] = lowest(row[i] < BigInt(0) ? [-row[size], -row[i]] : [row[size], row[i]]);
    return (top < BigInt(0) ? "-" : "") + simplestOf({ top: top < BigInt(0) ? -top : top, bottom });
  });
  return { equations, values, elimination: [] };
}

const read: ShapeRegistration["read"] = printed => {
  const sample = entries.get(JSON.stringify(printed)) ?? readAltered(printed);
  if (!sample) return null;
  const answer: Answer = { parts: sample.values.map((value, i) => ({ name: vars[i], kind: "fraction", value })) };
  const steps = [...sample.elimination, ...sample.values.map((value, i) => `Substitute: ${vars[i]} = ${value}`).reverse(), sample.values.join(", ")].map(said);
  return {
    answer,
    features: { systems: sample.equations },
    widths: { characters: Math.max(...[...sample.equations, ...sample.values].map(value => value.length)) },
    steps,
  };
};
const two = [all[0], all[1]];
export const linearSystemFacts: ShapeRegistration = {
  id: "system.linear",
  working: "system-elimination",
  templates: new Map([[WORKED_SYSTEMS, TEMPLATES.get(WORKED_SYSTEMS)!]]),
  limits: {
    systems: {
      values: fc.oneof(
        { weight: 8, arbitrary: fc.subarray(twoUnknowns, { minLength: 1 }) },
        { weight: 1, arbitrary: fc.tuple(fc.constant(threeEquations)) },
        { weight: 1, arbitrary: fc.tuple(fc.constant(fourEquations)) },
      ),
      allows: (feature, limit) => Array.isArray(limit) && limit.some(value => JSON.stringify(value) === JSON.stringify(feature)),
      widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Map([...a, ...b].map(value => [JSON.stringify(value), value])).values()] : [],
      bad: [undefined, null, [], [threeEquations, threeEquations], [["x+y=2", "2x+2y=4"]]],
    },
  },
  read,
  space: all.map(rows),
  cases: [
    { name: "two labelled solutions", limits: { systems: twoUnknowns } },
    { name: "three labelled solutions", limits: { systems: [threeEquations] } },
    { name: "four labelled solutions", limits: { systems: [fourEquations] } },
  ],
  smallSpaces: [{ name: "two triangular systems", limits: { systems: two }, questions: two.map(rows) }],
  witnesses: [{ limit: "systems", limits: { systems: two }, inside: rows(two[0]), outside: rows(threeEquations) }],
  harder: [{ name: "more equations", easier: rows(two[0]), harder: rows(fourEquations) }],
  examples: [threeEquations, fourEquations, pivotEquations].map(equations => {
    const printed = rows(equations), sample = read(printed)!;
    return { name: equations === pivotEquations ? "swap pivot rows" : `${equations.length} variables`, rows: printed, answer: sample.answer, steps: sample.steps };
  }),
  refusedLimits: [{ name: "singular system", raw: { systems: [["x+y=2", "2x+2y=4"]] }, problem: "systems must contain distinct groups of two to four linear equations with exactly one solution" }],
  refusedRows: [
    { name: "singular system", rows: rows(["x+y=2", "2x+2y=4"]) },
    { name: "swapped labels", rows: [...threeEquations, "y=□x=□", "z=□"] },
  ],
};
