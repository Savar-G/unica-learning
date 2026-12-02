import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

function register(simplify: boolean): ShapeRegistration {
  const forms = [];
  for (let n = 4; n <= 567; n++) {
    for (const base of [2, 3, 5, 7]) {
      const factor = Math.sqrt(n / base);
      if (!Number.isInteger(factor) || factor < 2 || factor > 9) continue;
      const text = simplify ? `Simplify sqrt(${n})` : `sqrt(${n / base}) × sqrt(${base})`;
      const value = `${factor}sqrt(${base})`;
      const answer: Answer = { parts: [{ name: "answer", kind: simplify ? "simplest-radical" : "radical", value }] };
      forms.push({ text, factor, steps: [`${factor} × ${factor} × ${base} = ${n}`, value].map(said), answer });
    }
  }
  const first = forms[0], last = forms[forms.length - 1];
  const rows = (entry: typeof first) => line(entry.text);
  return {
    id: simplify ? "root.simplify" : "root.product", working: "radical",
    limits: { factor: rangeLimit(2, 9) }, space: forms.map(rows),
    read(lines) {
      const q = forms.find(f => f.text === expressionIn(lines));
      return q ? { features: { factor: q.factor }, widths: { characters: q.text.length }, answer: q.answer, steps: q.steps } : null;
    },
    cases: [{ name: "square factors", limits: { factor: { min: 2, max: 9 } } }],
    smallSpaces: [{ name: "extract two", limits: { factor: { min: 2, max: 2 } }, questions: forms.filter(f => f.factor === 2).map(rows) }],
    witnesses: [{ limit: "factor", limits: { factor: { min: 2, max: 4 } }, inside: rows(first), outside: rows(last) }],
    harder: [{ name: "larger radicand", easier: rows(first), harder: rows(last) }],
    examples: [{ name: "square factor of four", rows: rows(first), answer: first.answer, steps: first.steps }],
    refusedLimits: [{ name: "zero factor", raw: { factor: { min: 0, max: 2 } }, problem: "factor must be from 2 to 9" }],
    refusedRows: [{ name: "square-free radicand", rows: line(simplify ? "Simplify sqrt(7)" : "sqrt(3) × sqrt(2)") }],
  };
}
export const simplifyRootRegistration = register(true);
export const productRootRegistration = register(false);
