import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const forms = ["monic", "divide-first"] as const;
type Form = (typeof forms)[number];
const halfLinear = { min: 1, max: 7 };
const constant = { min: 1, max: 15 };
const full = { form: "monic", halfLinear, constant };
const twice = { ...full, form: "divide-first" };
const exact = (h: number, c: number) => ({ ...full, halfLinear: { min: h, max: h }, constant: { min: c, max: c } });

function fact(form: Form, h: number, c: number) {
  const doubled = form === "divide-first";
  const left = doubled ? `2x^2+${h + h + h + h}x` : `x^2-${h + h}x`;
  const rhs = doubled ? c + c : c;
  const signedCenter = doubled ? -h : h;
  const squared = c + signedCenter * signedCenter;
  let factor = Math.floor(Math.sqrt(squared));
  while (squared % (factor * factor)) factor--;
  const radicand = squared / (factor * factor);
  if (radicand === 1) return null;
  const value = `${signedCenter}±${factor === 1 ? "" : factor}√${radicand}`;
  const answer: Answer = { parts: [{ name: "answer", kind: "quadratic-solutions", value }] };
  const text = `${left}=${rhs}, x`;
  const sign = signedCenter < 0 ? "+" : "-";
  return {
    text, answer, features: { form, halfLinear: h, constant: c },
    widths: { characters: Math.max(text.length, value.length) },
    steps: [
      ...(doubled ? [`Divide by 2 to get x^2+${h + h}x=${c}`] : []),
      `${c} + ${squared - c} = ${squared}`,
      `(x${sign}${h})^2 = ${squared}`,
      value,
    ].map(said),
  };
}

const facts = forms.flatMap(form => Array.from({ length: 7 }, (_, h) =>
  Array.from({ length: 15 }, (_, c) => fact(form, h + 1, c + 1))).flat()).filter(entry => entry !== null);
const examples = [fact("monic", 4, 6), fact("divide-first", 3, 5)].flatMap(example => example ? [{
  name: example.features.form, rows: line(example.text), answer: example.answer, steps: example.steps,
}] : []);

export const completeSquareSurdsFacts: ShapeRegistration = {
  id: "quadratic.complete-square-surds",
  working: "quadratic-surd-square",
  limits: { form: choiceLimit(forms, "any"), halfLinear: rangeLimit(1, 7), constant: rangeLimit(1, 15) },
  space: facts.map(entry => line(entry.text)),
  read: rows => facts.find(entry => entry.text === expressionIn(rows)) ?? null,
  cases: [{ name: "complete the monic square", limits: full }, { name: "divide first and complete the square", limits: twice }],
  smallSpaces: [{ name: "one irrational pair", limits: exact(4, 6), questions: [line("x^2-8x=6, x")] }],
  examples,
  harder: [{ name: "normalize first", easier: line("x^2-6x=5, x"), harder: line("2x^2+12x=10, x") }],
  witnesses: [
    { limit: "form", limits: exact(3, 5), inside: line("x^2-6x=5, x"), outside: line("2x^2+12x=10, x") },
    { limit: "halfLinear", limits: exact(3, 5), inside: line("x^2-6x=5, x"), outside: line("x^2-8x=5, x") },
    { limit: "constant", limits: exact(3, 5), inside: line("x^2-6x=5, x"), outside: line("x^2-6x=6, x") },
  ],
  refusedLimits: [{ name: "rational roots", raw: exact(2, 5), problem: "no question meets these limits" }],
  refusedRows: [
    { name: "rational roots", rows: line("x^2-4x=5, x") },
    { name: "no shift", rows: line("x^2=7, x") },
    { name: "divide with fractional result", rows: line("2x^2+12x=11, x") },
    { name: "formula prompt", rows: line("x^2-6x-5=0, x") },
  ],
};
