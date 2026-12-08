import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";
const modes = ["divide", "both", "bounds", "overlap", "scale", "bracket", "empty", "chain"] as const;
type Mode = (typeof modes)[number];
const limits = { mode: "any", start: { min: -3, max: 5 } };
function fact(mode: Mode, n: number) {
  const hi = n + 3;
  const forms = {
    divide: [`x/3-2>${n}, x`, `x>${(n + 2) * 3}`, [`3 × (${n} + 2) = ${(n + 2) * 3}`]],
    both: [`x/2+1<=x/3+(${n}), x`, `x<=${(n - 1) * 6}`, [`6 × (${n} - 1) = ${(n - 1) * 6}`]],
    bounds: [`x>${n} and x<=${hi}, x`, `${n}<x<=${hi}`, [`${n} + 3 = ${hi}`]],
    overlap: [`x>${n} and x>=${hi}, x`, `x>=${hi}`, [`${hi} - (${n}) = 3`]],
    scale: [
      `2x>${n * 2} and x+1<${hi + 1}, x`,
      `${n}<x<${hi}`,
      [`${n * 2} ÷ 2 = ${n}`, `${hi + 1} - 1 = ${hi}`],
    ],
    bracket: [
      `2(x-1)>=${2 * n - 2} and x/3<${hi}, x`,
      `${n}<=x<${hi * 3}`,
      [`${2 * n - 2} ÷ 2 + 1 = ${n}`, `3 × ${hi} = ${hi * 3}`],
    ],
    empty: [`x<${n} and x>=${hi}, x`, "empty set", [`${hi} - (${n}) = 3`]],
    chain: [
      `${2 * n + 1}<2x+1<=${2 * hi + 1}, x`,
      `${n}<x<=${hi}`,
      [`(${2 * n + 1} - 1) ÷ 2 = ${n}`, `(${2 * hi + 1} - 1) ÷ 2 = ${hi}`],
    ],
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
const example = fact("bracket", -1);
export const inequalityIntersectionFacts: ShapeRegistration = {
  id: "inequality.intersection",
  working: "intersection",
  limits: { mode: choiceLimit(modes, "any"), start: rangeLimit(-3, 5) },
  space: entries.map((e) => line(e.text)),
  read(rows) {
    return entries.find((e) => e.text === expressionIn(rows)) ?? null;
  },
  cases: [{ name: "one or two bounds", limits }],
  smallSpaces: [
    {
      name: "two adjacent starts",
      limits: { mode: "chain", start: { min: 2, max: 3 } },
      questions: [line(fact("chain", 2).text), line(fact("chain", 3).text)],
    },
  ],
  examples: [
    {
      name: "bounds with opposite operations",
      rows: line(example.text),
      answer: example.answer,
      steps: example.steps,
    },
  ],
  harder: [
    {
      name: "intersect two affine bounds",
      easier: line(fact("bounds", -1).text),
      harder: line(example.text),
    },
  ],
  witnesses: [
    {
      limit: "mode",
      limits: { ...limits, mode: "bounds" },
      inside: line(fact("bounds", 1).text),
      outside: line(example.text),
    },
    {
      limit: "start",
      limits: { ...limits, start: { min: 0, max: 3 } },
      inside: line(fact("scale", 3).text),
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
