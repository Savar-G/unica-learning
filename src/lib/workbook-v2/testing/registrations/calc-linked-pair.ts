import fc from "fast-check";
import { WORKED_LINKED_CALCULATIONS, type Answer } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const all: [string, string][] = [2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => [`+(-${n})`, `-(-${n})`]);
const rows = ([a, b]: [string, string]) => ["Compare the two calculations.", a + "□", b + "□"];
const few = all.slice(0, 2);
const table = new Map(all.map((pair, i) => [JSON.stringify(rows(pair)), { pair, n: i + 2 }]));

function facts(pair: [string, string], n: number) {
  const answer: Answer = { parts: [
    { name: "blank-1", kind: "fraction", value: String(-n) }, { name: "blank-2", kind: "fraction", value: String(n) },
  ] };
  return { answer, features: { pairs: pair }, widths: { characters: pair[0].length },
    steps: [`${pair[0]} = ${-n}`, `${pair[1]} = ${n}`, `${-n}, ${n}`].map(said) };
}

export const linkedCalculationFacts: ShapeRegistration = {
  id: "calc.linked-pair",
  working: "labelled-fields",
  templates: new Map([[WORKED_LINKED_CALCULATIONS, TEMPLATES.get(WORKED_LINKED_CALCULATIONS)!]]),
  limits: {
    pairs: {
      values: fc.subarray(all, { minLength: 1 }),
      allows: (pair, limit) => Array.isArray(limit) && limit.some(value => JSON.stringify(value) === JSON.stringify(pair)),
      widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Map([...a, ...b].map(pair => [JSON.stringify(pair), pair])).values()] : [],
      bad: [undefined, null, [], [["+(-2)", "bad"]], [all[0], all[0]]],
    },
  },
  read(pieces) {
    const found = table.get(JSON.stringify(pieces));
    if (found) return facts(found.pair, found.n);
    if (pieces.length !== 3 || pieces[0] !== "Compare the two calculations." || pieces[1] === pieces[2]) return null;
    const [first, second] = pieces.slice(1).map(piece => /^(0?[+-]|--)?\(-([2-9]|10)\)□$/.exec(piece));
    if (!first || !second) return null;
    const pair: [string, string] = [pieces[1].slice(0, -1), pieces[2].slice(0, -1)];
    const proof = facts(pair, Number(first[2]));
    const values = [first, second].map(([, sign, magnitude]) => String(sign === "-" || sign === "0-" ? Number(magnitude) : -Number(magnitude)));
    proof.answer.parts.forEach((part, i) => { part.value = values[i]; });
    return { ...proof, steps: [...pair.map((text, i) => `${text} = ${values[i]}`), values.join(", ")].map(said) };
  },
  space: all.map(rows),
  cases: [{ name: "linked signs", limits: { pairs: all } }],
  smallSpaces: [{ name: "two sign pairs", limits: { pairs: few }, questions: few.map(rows) }],
  witnesses: [{ limit: "pairs", limits: { pairs: few }, inside: rows(few[0]), outside: rows(all[3]) }],
  harder: [{ name: "longer written pair", easier: rows(all[0]), harder: rows(all[8]) }],
  examples: [{ name: "keep and reverse", rows: rows(all[0]), ...facts(all[0], 2) }],
  refusedLimits: [{ name: "missing calculation", raw: { pairs: [["-(2)"]] }, problem: "supply distinct calculation pairs with exact answers" }],
  refusedRows: [{ name: "missing answer box", rows: rows(all[0]).slice(0, 2) }],
};
