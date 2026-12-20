import { AREA_PROOF_TEMPLATE, PROOF_SHAPE, type Answer } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const variants = ["abc", "xyz", "pqr", "uvw"];
const reasons = [
  { id: "equal-areas", label: "They count the same area." },
  { id: "equal-perimeters", label: "They count the same perimeter." },
  { id: "equal-sides", label: "All three sides are equal." },
];
const rowsFor = (variant: number) => {
  const [a, b, c] = variants[variant];
  const offset = variant % 3;
  const options = [...reasons.slice(offset), ...reasons.slice(0, offset)];
  return [
    "Four identical right triangles surround a square.",
    `Each triangle has legs ${a} and ${b} and hypotenuse ${c}.`,
    variant < 2 ? `Outer area: square of (${a} + ${b}). Inner area: square of ${c}.`
      : `The outer side is ${a} + ${b}. The inner side is ${c}.`,
    "Total area of the four triangles =□",
    "Why does inner area plus the four areas equal outer area?",
    JSON.stringify(options.map(option => option.label)),
    "Expand the outer area and cancel the triangle area.",
    "□",
  ];
};
const entries = variants.map(([a, b, c], variant) => {
  const offset = variant % 3;
  const options = [...reasons.slice(offset), ...reasons.slice(0, offset)];
  const area = `2${a}${b}`, relation = `${a}^2+${b}^2=${c}^2`;
  const answer: Answer = { parts: [
    { name: "blank-1", kind: "proof-expression", value: area },
    { name: "blank-2", kind: "proof-reason", value: "equal-areas", options },
    { name: "blank-3", kind: "proof-equation", value: relation },
  ] };
  return { features: { variant }, widths: { answer: relation.length }, answer, steps: [
    { text: "Use the area of four triangles and the inner square.", marks: [] },
    { text: `${area}, They count the same area., ${relation}`, marks: [] },
  ] };
});
const range = (min: number, max = min) => ({ variant: { min, max } });

export const areaProofRegistration: ShapeRegistration = {
  id: PROOF_SHAPE, working: "area-proof",
  templates: new Map([[AREA_PROOF_TEMPLATE, TEMPLATES.get(AREA_PROOF_TEMPLATE)!]]),
  limits: { variant: rangeLimit(0, 3) },
  space: variants.map((_, i) => rowsFor(i)),
  read: rows => entries.find((_, i) => JSON.stringify(rowsFor(i)) === JSON.stringify(rows)) ?? null,
  cases: [{ name: "guided areas and independent sides", limits: range(0, 3) }],
  smallSpaces: [{ name: "guided areas", limits: range(0), questions: [rowsFor(0)] }],
  witnesses: [{ limit: "variant", limits: range(0), inside: rowsFor(0), outside: rowsFor(1) }],
  harder: [{ name: "derive area from lengths", easier: rowsFor(0), harder: rowsFor(2) }],
  examples: [{ name: "area comparison", rows: rowsFor(0), answer: entries[0].answer, steps: entries[0].steps }],
  refusedLimits: [{ name: "unknown variant", raw: range(4), problem: "variant must be from 0 to 3" }],
  refusedRows: [{ name: "missing written steps", rows: rowsFor(0).slice(0, 3) }],
};
