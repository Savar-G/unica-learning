import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const modes = ["fractional-linear", "scaled", "difference", "fractional-leading", "fractional-linear-alternate", "fractional-leading-alternate", "nonzero-middle"] as const;
type Mode = (typeof modes)[number];
const limits = { form: "any", size: { min: 1, max: 7 } };
function quarters(k: number) {
  if (k % 4 === 0) return String(k / 4);
  if (k % 2 === 0) return `${k / 2}/2`;
  return `${k}/4`;
}
function fact(form: Mode, n: number) {
  let a = 1,
    b = 0,
    c = -n * n,
    low = -4 * n,
    high = 4 * n,
    text = `x^2-${n * n}=0, x`;
  const ratio = (numerator: number, denominator: number) => {
    for (let common = denominator; common >= 1; common--) {
      if (numerator % common === 0 && denominator % common === 0) {
        const top = numerator / common, bottom = denominator / common;
        return bottom === 1 ? String(top) : `${top}/${bottom}`;
      }
    }
    throw new Error("A denominator must be positive");
  };
  if (form === "fractional-linear") {
    low = -n - 2;
    high = n;
    a = 16;
    b = 8;
    c = low * high;
    text = `x^2+x/2=${ratio(-c, 16)}, x`;
  } else if (form === "fractional-linear-alternate") {
    low = 2 - 2 * n;
    high = 2 + 2 * n;
    a = 4;
    b = -4;
    c = 1 - n * n;
    text = `x^2-x=${ratio(-c, 4)}, x`;
  } else if (form === "fractional-leading-alternate") {
    low = -4 * (n + 1);
    high = 4 * (n - 1);
    b = 2;
    c = 1 - n * n;
    text = `x^2/3+2x/3=${ratio(-c, 3)}, x`;
  } else if (form === "nonzero-middle") {
    low = -4 * (n + 1);
    high = 4 * n;
    b = 1;
    c = -n * (n + 1);
    text = `x^2+x${c}=0, x`;
  } else if (form === "scaled") {
    low = -4 * n;
    high = 8 * n;
    a = 2;
    b = -2 * n;
    c = -4 * n * n;
    text = `2x^2${b}x${c}=0, x`;
  } else if (form === "fractional-leading") {
    high = 4 * (n + 1);
    b = -1;
    c = -n * (n + 1);
    text = `x^2/2-x/2=${-c / 2}, x`;
  }
  const first = quarters(low),
    second = quarters(high),
    value = `${first}, ${second}`;
  const root = ((high - low) * a) / 4;
  const answer: Answer = { parts: [{ name: "answer", kind: "quadratic-solutions", value }] };
  const steps = [
    `(${b}) × (${b}) - 4 × ${a} × (${c}) = ${root * root}`,
    `${root} × ${root} = ${root * root}`,
    `(${-b} - ${root}) ÷ ${2 * a} = ${first}`,
    `(${-b} + ${root}) ÷ ${2 * a} = ${second}`,
    value,
  ].map(said);
  return {
    text,
    answer,
    steps,
    features: { form, size: n },
    widths: { characters: Math.max(text.length, value.length) },
  };
}
const all = modes
  .flatMap((m) => Array.from({ length: 7 }, (_, i) => fact(m, i + 1)))
  .filter((e) => e.answer.parts[0].value.length <= 9);
const example = fact("scaled", 4);
export const quadraticFormulaFacts: ShapeRegistration = {
  id: "quadratic.formula",
  working: "paired-roots",
  limits: { form: choiceLimit(modes, "any"), size: rangeLimit(1, 7) },
  space: all.map((e) => line(e.text)),
  read(rows) {
    return all.find((e) => e.text === expressionIn(rows)) ?? null;
  },
  cases: [{ name: "standard and fractional coefficient forms", limits }],
  smallSpaces: [
    {
      name: "difference of two squares",
      limits: { form: "difference", size: { min: 3, max: 4 } },
      questions: [line(fact("difference", 3).text), line(fact("difference", 4).text)],
    },
  ],
  examples: [
    { name: "scaled standard form", rows: line(example.text), answer: example.answer, steps: example.steps },
  ],
  harder: [
    {
      name: "larger discriminant",
      easier: line(fact("scaled", 2).text),
      harder: line(fact("scaled", 4).text),
    },
  ],
  witnesses: [
    {
      limit: "form",
      limits: { ...limits, form: "scaled" },
      inside: line(example.text),
      outside: line(fact("difference", 4).text),
    },
    {
      limit: "size",
      limits: { ...limits, size: { min: 3, max: 4 } },
      inside: line(example.text),
      outside: line(fact("scaled", 7).text),
    },
  ],
  refusedLimits: [
    { name: "empty size", raw: { ...limits, size: { min: 0, max: 0 } }, problem: "size must be from 1 to 7" },
  ],
  refusedRows: [{ name: "imaginary roots", rows: line("x^2+9=0, x") }],
};
