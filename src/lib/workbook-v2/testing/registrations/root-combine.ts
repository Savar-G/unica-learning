import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";
const modes = [
  "prime-product",
  "like-product",
  "subtract",
  "three-terms",
  "three-terms-alternate",
  "conjugates",
  "square-minus",
  "quotient-minus",
  "quotient-plus",
  "divide-sum",
  "mixed-quotients",
] as const;
type Mode = (typeof modes)[number];
const limits = { mode: "any", scale: { min: 1, max: 5 } };
const sqrt = (n: number | string) => `sqrt(${n})`;
const coeff = (n: number, b: number) => (n === 1 ? "" : String(n)) + sqrt(b);
function fact(mode: Mode, n: number, b: number) {
  const plain = sqrt(b),
    r = sqrt(b * n * n),
    s = sqrt(b * (n + 1) * (n + 1)),
    p = [7, 11, 13, 17, 19][n - 1];
  const specs = {
    "prime-product": [`${plain} × ${sqrt(p)}`, sqrt(p * b), `${b} × ${p} = ${p * b}`],
    "like-product": [`${r} × ${s}`, String(n * (n + 1) * b), `${n} × ${n + 1} × ${b} = ${n * (n + 1) * b}`],
    subtract: [`${s}-${plain}`, coeff(n, b), `${n + 1} - 1 = ${n}`],
    "three-terms": [`${r}+${s}-${plain}`, coeff(2 * n, b), `${n} + ${n + 1} - 1 = ${n * 2}`],
    "three-terms-alternate": [`${s}+${sqrt(b * (n + 3) ** 2)}-${sqrt(4 * b)}`, coeff(2 * n + 2, b), `${n + 1} + ${n + 3} - 2 = ${2 * n + 2}`],
    conjugates: [`(${plain}+${n})(${plain}-${n})`, String(b - n * n), `${b} - ${n} × ${n} = ${b - n * n}`],
    "square-minus": [
      `(${plain}+${n})^2-${sqrt(b * (n + n) ** 2)}`,
      String(n * n + b),
      `${b} + ${n} × ${n} = ${n * n + b}`,
    ],
    "quotient-minus": [`${b * (n + 1)}/${plain}-${plain}`, coeff(n, b), `${b * (n + 1)} ÷ ${b} - 1 = ${n}`],
    "quotient-plus": [`${b * n}/${plain}+${plain}`, coeff(n + 1, b), `${b * n} ÷ ${b} + 1 = ${n + 1}`],
    "divide-sum": [`(${r}+${plain})/${plain}`, String(n + 1), `${n} + 1 = ${n + 1}`],
    "mixed-quotients": [
      `${sqrt(b === 2 ? "1/2" : `${b}/4`)}+${r}/sqrt(4)`,
      n % 2 ? coeff((n + 1) / 2, b) : coeff(n + 1, b) + "/2",
      `1/2 + ${n}/2 = ${n + 1}/2`,
    ],
  };
  const [text, value, work] = specs[mode];
  const answer: Answer = { parts: [{ name: "answer", kind: "simplest-radical", value }] };
  return {
    text,
    answer,
    features: { mode, scale: n },
    steps: [work, value].map(said),
    widths: { characters: Math.max(text.length, value.length) },
  };
}
const entries = modes
  .flatMap((m) => Array.from({ length: 5 }, (_, i) => [2, 3, 5].map((b) => fact(m, i + 1, b))).flat())
  .filter((e) => e.answer.parts[0].value.length <= 9);
const example = fact("square-minus", 4, 3);
export const combineRadicalsFacts: ShapeRegistration = {
  id: "root.combine",
  working: "radical-arithmetic",
  limits: { mode: choiceLimit(modes, "any"), scale: rangeLimit(1, 5) },
  space: entries.map((e) => line(e.text)),
  read(rows) {
    return entries.find((e) => e.text === expressionIn(rows)) ?? null;
  },
  cases: [{ name: "combine simplified terms", limits }],
  smallSpaces: [
    {
      name: "three bases",
      limits: { mode: "subtract", scale: { min: 2, max: 2 } },
      questions: [2, 3, 5].map((b) => line(fact("subtract", 2, b).text)),
    },
  ],
  witnesses: [
    {
      limit: "mode",
      limits: { ...limits, mode: "subtract" },
      inside: line(fact("subtract", 2, 5).text),
      outside: line(example.text),
    },
    {
      limit: "scale",
      limits: { ...limits, scale: { min: 3, max: 5 } },
      inside: line(example.text),
      outside: line(fact("subtract", 2, 5).text),
    },
  ],
  harder: [
    {
      name: "extra term",
      easier: line(fact("subtract", 2, 3).text),
      harder: line(fact("three-terms", 2, 3).text),
    },
  ],
  examples: [
    {
      name: "subtract the cross term",
      rows: line(example.text),
      answer: example.answer,
      steps: example.steps,
    },
  ],
  refusedLimits: [
    {
      name: "zero coefficient",
      raw: { ...limits, scale: { min: 0, max: 1 } },
      problem: "scale must be from 1 to 5",
    },
  ],
  refusedRows: [{ name: "zero denominator", rows: line("sqrt(3)/sqrt(0)") }],
};
