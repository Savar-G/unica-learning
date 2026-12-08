import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";
const modes = ["shift", "positive", "negative", "both", "grouped", "decimal"] as const;
type Mode = (typeof modes)[number];
const limits = { mode: "any", start: { min: -3, max: 5 } };
function fact(mode: Mode, n: number) {
  const forms = {
    shift: [`x-5<${n - 5}, x`, `x<${n}`, [`${n - 5} + 5 = ${n}`]],
    positive: [`4x>=${4 * n}, x`, `x>=${n}`, [`${4 * n} ÷ 4 = ${n}`]],
    negative: [`-3x<${-3 * n}, x`, `x>${n}`, [`${-3 * n} ÷ (-3) = ${n}`]],
    both: [`5x<=2x+(${3 * n}), x`, `x<=${n}`, [`${3 * n} ÷ 3 = ${n}`]],
    grouped: [`4(x+2)>${4 * (n + 2)}, x`, `x>${n}`, [`${4 * (n + 2)} ÷ 4 - 2 = ${n}`]],
    decimal: [`0.5x>=${n / 2}, x`, `x>=${n}`, [`${n / 2} × 2 = ${n}`]],
  } as const;
  const [text, value, work] = forms[mode];
  const answer: Answer = { parts: [{ name: "answer", kind: "linear-inequality", value }] };
  return {
    text,
    answer,
    steps: [...work, value].map(said),
    features: { mode, start: n },
    widths: { characters: Math.max(text.length, value.length) },
  };
}
const entries = modes.flatMap((m) => Array.from({ length: 9 }, (_, i) => fact(m, i - 3)));
const example = fact("grouped", -1);
export const linearInequalityFacts: ShapeRegistration = {
  id: "inequality.linear",
  working: "inequality",
  limits: { mode: choiceLimit(modes, "any"), start: rangeLimit(-3, 5) },
  space: entries.map((e) => line(e.text)),
  read(rows) {
    return entries.find((e) => e.text === expressionIn(rows)) ?? null;
  },
  cases: [{ name: "single linear comparisons", limits }],
  smallSpaces: [
    {
      name: "two adjacent starts",
      limits: { mode: "decimal", start: { min: 2, max: 3 } },
      questions: [line(fact("decimal", 2).text), line(fact("decimal", 3).text)],
    },
  ],
  examples: [
    {
      name: "grouped terms",
      rows: line(example.text),
      answer: example.answer,
      steps: example.steps,
    },
  ],
  harder: [
    {
      name: "expand grouped terms",
      easier: line(fact("positive", -1).text),
      harder: line(example.text),
    },
  ],
  witnesses: [
    {
      limit: "mode",
      limits: { ...limits, mode: "positive" },
      inside: line(fact("positive", 1).text),
      outside: line(example.text),
    },
    {
      limit: "start",
      limits: { ...limits, start: { min: 0, max: 3 } },
      inside: line(fact("both", 3).text),
      outside: line(example.text),
    },
  ],
  refusedRows: [{ name: "unreadable comparison", rows: line("2x=>5 and x<7, x") }],
  refusedLimits: [
    {
      name: "out of range",
      raw: { ...limits, start: { min: -4, max: 0 } },
      problem: "start must be from -3 to 5",
    },
  ],
};
