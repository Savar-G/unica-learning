import type { Answer } from "../../contract";
import { WORKSHEET_DIAGRAM_TEMPLATE } from "../../layout/practice-ink";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const modes = ["relation", "equilateral"] as const;
const range = (min: number, max = min) => ({ min, max });
const limits = { mode: "any", size: range(1, 6) };
const order = ["abc", "acb", "bac", "bca", "cab", "cba"];
const facts = order.flatMap((letters, i) => {
  const [a, b, c] = letters;
  const size = i + 1;
  const equality = [a, b].sort().join("^2+") + "^2=" + c + "^2";
  const base = [size, size * size].map(n => (n === 1 ? "" : n) + "sqrt(3)");
  const written: Answer = { parts: [
    { name: "blank-1", kind: "proof-expression", value: c }, { name: "blank-2", kind: "proof-equation", value: equality },
  ] };
  const area: Answer = { parts: base.map((value, index) => ({ name: `blank-${index + 1}`, kind: "finished-root", value })) };
  return [
    { shown: [`Legs ${a} and ${b}`, "Hyp.□", "Rule□"], answer: written, features: { mode: "relation", size },
      widths: { answer: equality.length }, steps: [said("The hypotenuse is opposite the marked right angle. Add the squares of the two legs."), said(`${c}, ${equality}`)] },
    { shown: [`Equal sides of ${2 * size}`, "Height□", "Area□"], answer: area, features: { mode: "equilateral", size },
      widths: { answer: base[1].length },
      steps: [said("The altitude divides the base into two equal parts. Find the height using a right triangle, then use half the base times the height."), said(base.join(", "))] },
  ];
});
const example = facts[0];

export const geometryWorksheetFacts: ShapeRegistration = {
  id: "geometry.worksheet", working: "line-worksheet",
  templates: new Map([[WORKSHEET_DIAGRAM_TEMPLATE, TEMPLATES.get(WORKSHEET_DIAGRAM_TEMPLATE)!]]),
  limits: { mode: choiceLimit(modes, "any"), size: rangeLimit(1, 6) },
  space: facts.map(entry => entry.shown),
  read: input => facts.find(entry => input.length === entry.shown.length && input.every((row, i) => row === entry.shown[i])) ?? null,
  cases: [{ name: "letters and exact equilateral measures", limits }],
  smallSpaces: [{ name: "two arrangements of a right triangle", limits: { mode: "relation", size: range(1, 2) },
    questions: [example.shown, facts[2].shown] }],
  witnesses: [
    { limit: "mode", limits: { ...limits, mode: "relation" }, inside: example.shown, outside: facts[1].shown },
    { limit: "size", limits: { ...limits, size: range(1) }, inside: example.shown, outside: facts[2].shown },
  ],
  harder: [{ name: "exact area after finding the height", easier: example.shown, harder: facts[1].shown }],
  examples: [{ name: "mark the hypotenuse and relation in separate boxes", rows: example.shown, answer: example.answer, steps: example.steps }],
  refusedRows: [{ name: "missing the relation box", rows: example.shown.slice(0, -1) as Rows }],
  refusedLimits: [{ name: "size exceeds the set", raw: { ...limits, size: range(7) }, problem: "size must be from 1 to 6" }],
};
