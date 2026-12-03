import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const bases = [2, 3, 5, 7];
const modes = ["single", "scaled", "fraction", "quotient"] as const;
const range = { min: 1, max: 10 };
const limits = { mode: "any", numerator: range };
const entries = modes
  .flatMap((mode) =>
    Array.from({ length: 10 }, (_, i) => i + 1).flatMap((n) =>
      bases.map((b) => {
        const radical = `sqrt(${b})`,
          rootTop = mode === "fraction" || mode === "quotient";
        const top = rootTop ? `sqrt(${n})` : String(n);
        const text =
          mode === "fraction"
            ? `sqrt(${n}/${b})`
            : mode === "quotient"
              ? `sqrt(${4 * n})/sqrt(${4 * b})`
              : top + "/" + (mode === "scaled" ? `(2${radical})` : radical);
        const denominator = (mode === "scaled" ? 2 : 1) * b;
        const resultSquared = (rootTop ? n : n * n) * b;
        // Enumerate reduced coefficients. Cross multiplication proves the candidate exactly.
        let value = "";
        for (let d = 1; d <= denominator && !value; d++) {
          for (let c = 12; c >= 1; c--) {
            const r = (resultSquared * d * d) / (denominator * denominator * c * c);
            if (!Number.isInteger(r) || r < 1) continue;
            const term = r === 1 ? String(c) : (c === 1 ? "" : String(c)) + `sqrt(${r})`;
            value = term + (d === 1 ? "" : "/" + d);
            break;
          }
        }
        const answer: Answer = { parts: [{ name: "answer", kind: "simplest-radical", value }] };
        return {
          text,
          mode,
          n,
          b,
          answer,
          steps: [
            `${radical} × ${radical} = ${b}`,
            `${top} × ${radical} / ${denominator} = ${value}`,
            value,
          ].map(said),
        };
      }),
    ),
  )
  .filter((entry) => entry.answer.parts[0].value.length <= 9);
const rows = (text: string) => line(text);
const example = entries.find((e) => e.text === "3/(2sqrt(3))")!;
export const rationalizeFacts: ShapeRegistration = {
  id: "root.rationalize",
  working: "rationalize",
  limits: { mode: choiceLimit(modes, "any"), numerator: rangeLimit(1, 10) },
  space: entries.map((e) => rows(e.text)),
  read(lines) {
    const e = entries.find((entry) => entry.text === expressionIn(lines));
    return e
      ? {
          features: { mode: e.mode, numerator: e.n },
          answer: e.answer,
          steps: e.steps,
          widths: { characters: Math.max(e.text.length, e.answer.parts[0].value.length) },
        }
      : null;
  },
  cases: [{ name: "radical denominators", limits }],
  smallSpaces: [
    {
      name: "fixed numerator",
      limits: { mode: "single", numerator: { min: 3, max: 3 } },
      questions: [rows("3/sqrt(3)")],
    },
  ],
  witnesses: [
    {
      limit: "mode",
      limits: { ...limits, mode: "single" },
      inside: rows("3/sqrt(3)"),
      outside: rows("sqrt(3/3)"),
    },
    {
      limit: "numerator",
      limits: { ...limits, numerator: { min: 2, max: 4 } },
      inside: rows("3/sqrt(3)"),
      outside: rows("5/sqrt(5)"),
    },
  ],
  examples: [
    {
      name: "rationalize a scaled denominator",
      rows: rows(example.text),
      answer: example.answer,
      steps: example.steps,
    },
  ],
  harder: [{ name: "larger numerator", easier: rows("3/sqrt(3)"), harder: rows("9/sqrt(3)") }],
  refusedLimits: [
    {
      name: "zero numerator",
      raw: { ...limits, numerator: { min: 0, max: 0 } },
      problem: "numerator must be from 1 to 10",
    },
  ],
  refusedRows: [{ name: "zero denominator", rows: rows("sqrt(2/0)") }],
};
