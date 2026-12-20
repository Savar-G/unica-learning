import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const styles = ["square", "shifted", "even", "odd"] as const;
type Style = (typeof styles)[number];
const limits = { form: "any", radius: { min: 1, max: 6 } };
const sign = (n: number) => (n > 0 ? `+${n}` : String(n));

function fact(style: Style, lower: number, upper: number) {
  const h = -(lower + upper),
    r = upper - lower,
    rhs = -lower * upper;
  if (r < 1 || r > 16) return [];
  const allowed =
    style === "square"
      ? h === 0
      : style === "odd"
        ? [-5, -3, 1, 3, 5].includes(h)
        : [-6, -4, -2, 2, 4, 6].includes(h);
  if (!allowed) return [];
  const radius = Math.ceil(r / 2);
  const text =
    style === "square"
      ? `x^2=${upper * upper}, x`
      : style === "shifted"
        ? `(x${sign(h / 2)})^2=${(r * r) / 4}, x`
        : `x^2${h === 1 ? "+x" : h === -1 ? "-x" : sign(h) + "x"}=${rhs}, x`;
  const value = `${lower}, ${upper}`;
  const answer: Answer = { parts: [{ name: "answer", kind: "quadratic-solutions", value }] };
  const lines = style === "odd" || style === "even" ? [`${rhs} + (${h}/2) × (${h}/2) = ${r * r}/4`] : [];
  const steps = [...lines, `(-${r} - (${h})) ÷ 2 = ${lower}`, `(${r} - (${h})) ÷ 2 = ${upper}`, value].map(
    said,
  );
  return [
    {
      text,
      answer,
      steps,
      features: { form: style, radius },
      widths: { characters: Math.max(text.length, value.length) },
    },
  ];
}
const numbers = Array.from({ length: 23 }, (_, i) => i - 11);
const cases = styles.flatMap((style) => numbers.flatMap((a) => numbers.flatMap((b) => fact(style, a, b))));
const example = cases.find((c) => c.text === "x^2-5x=6, x")!;
export const completeSquareFacts: ShapeRegistration = {
  id: "quadratic.complete-square",
  working: "paired-roots",
  limits: { form: choiceLimit(styles, "any"), radius: rangeLimit(1, 8) },
  space: cases.map((c) => line(c.text)),
  read(rows) {
    return cases.find((c) => c.text === expressionIn(rows)) ?? null;
  },
  cases: [
    { name: "whole roots", limits },
    { name: "larger square roots", limits: { form: "square", radius: { min: 7, max: 8 } } },
  ],
  smallSpaces: [
    {
      name: "one radius",
      limits: { form: "square", radius: { min: 2, max: 2 } },
      questions: [line("x^2=4, x")],
    },
  ],
  witnesses: [
    {
      limit: "form",
      limits: { ...limits, form: "square" },
      inside: line("x^2=9, x"),
      outside: line("(x+1)^2=9, x"),
    },
    {
      limit: "radius",
      limits: { ...limits, radius: { min: 2, max: 3 } },
      inside: line("x^2=9, x"),
      outside: line("x^2=16, x"),
    },
  ],
  examples: [
    {
      name: "complete an odd coefficient",
      rows: line(example.text),
      answer: example.answer,
      steps: example.steps,
    },
  ],
  harder: [{ name: "larger square", easier: line("x^2=1, x"), harder: line("x^2=36, x") }],
  refusedRows: [{ name: "no real solution", rows: line("x^2=-4, x") }],
  refusedLimits: [
    {
      name: "radius below one",
      raw: { ...limits, radius: { min: 0, max: 1 } },
      problem: "radius must be from 1 to 8",
    },
  ],
};
