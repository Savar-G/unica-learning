import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

function forms(n: number) {
  return [2, -2].flatMap(a => ["<", "<="].map(symbol => {
    const rhs = a*n + 3, text = `${a}x + 3 ${symbol} ${rhs}`;
    const satisfies = (x: number) => symbol === "<" ? a*x+3 < rhs : a*x+3 <= rhs;
    const value = `x${satisfies(n-1) ? "<" : ">"}${satisfies(n) ? "=" : ""}${n}`;
    const answer: Answer = { parts: [{ name: "answer", kind: "linear-inequality", value }] };
    return { n, text, answer, steps: [`(${rhs} - 3) ÷ (${a}) = ${n}`, value].map(said) };
  }));
}
const questions = Array.from({ length: 19 }, (_, i) => forms(i-9)).flat();
const example = forms(2)[3];
export const inequalityRegistration: ShapeRegistration = {
  id: "ineq.linear", working: "inequality", limits: { boundary: rangeLimit(-9, 9) },
  read(lines) {
    const q = questions.find(q => q.text === expressionIn(lines));
    return q ? { answer: q.answer, steps: q.steps, widths: { characters: q.text.length }, features: { boundary: q.n } } : null;
  },
  space: questions.map(q => line(q.text)), cases: [{ name: "signed coefficients", limits: { boundary: { min: -9, max: 9 } } }],
  smallSpaces: [{ name: "boundary at zero", limits: { boundary: { min: 0, max: 0 } }, questions: forms(0).map(q => line(q.text)) }],
  witnesses: [{ limit: "boundary", limits: { boundary: { min: 0, max: 4 } }, inside: line(example.text), outside: line(forms(-2)[0].text) }],
  harder: [{ name: "reverse the inequality", easier: line(forms(2)[0].text), harder: line(example.text) }],
  examples: [{ name: "inclusive lower bound", rows: line(example.text), steps: example.steps, answer: example.answer }],
  refusedLimits: [{ name: "unsupported boundary", raw: { boundary: { min: -10, max: 2 } }, problem: "boundary must be from -9 to 9" }],
  refusedRows: [{ name: "noninteger boundary", rows: line("2x + 3 < 8") }],
};
