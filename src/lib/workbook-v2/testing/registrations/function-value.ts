import type { Answer } from "../../contract";
import { line, expressionIn, said } from "../fraction-facts";
import { rangeLimit, choiceLimit, type ShapeRegistration } from "../shape-registration";
const modes = ["quadratic", "remainder", "limit", "derivative", "integral", "pythagoras", "logarithm", "vertex", "slope", "modulus", "exponential", "cubic-derivative"];
const limits = { coefficient: { min: 2, max: 9 }, input: { min: 2, max: 9 }, mode: "any" };
const key = (n: number): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value: String(n) }] });
function forms(a: number, b: number) {
  const f = (x: number) => a*x*x;
  return [
    ["vertex", `Minimum y: y=(x-${a})^2+${b}`, `(${a} - ${a}) × (${a} - ${a}) + ${b}`, b],
    ["slope", `Slope through (0,${b}) and (2,${2*a+b})`, `(${2*a+b} - ${b}) ÷ 2`, a],
    ["modulus", `f(x)=|x-${a}|, f(${b})`, `${Math.max(a,b)} - ${Math.min(a,b)}`, Math.abs(b-a)],
    ["exponential", `f(x)=${a}^x, f(${b})`, Array(b).fill(String(a)).join(" × "), a**b],
    ["logarithm", `log base ${a} of ${a**b}`, Array.from({length:b}, () => String(a)).join(" × "), b],
    ["pythagoras", `Right legs ${(a+b)**2-b*b}, ${2*b*(a+b)}. Hypotenuse`, `(${a+b} × ${a+b}) + (${b} × ${b})`, Math.sqrt(((a+b)**2-b*b)**2+(2*b*(a+b))**2)],
    ["quadratic", `f(x)=${a}x^2+1, f(${b})`, `${a} × ${b} × ${b} + 1`, f(b)+1],
    ["remainder", `Remainder: (${a}x^2+1)/(x-${b})`, `${a} × ${b} × ${b} + 1`, f(b)+1],
    ["limit", `lim x->${b}: ${a}(x^2-${b*b})/(x-${b})`, `${a} × (${b} + ${b})`, a*(b+b)],
    ["derivative", `f(x)=${a}x^2, f'(${b})`, `2 × ${a} × ${b}`, (f(b+1)-f(b-1))/2],
    ["cubic-derivative", `f(x)=${a}x^3, f'(${b})`, `3 × ${a} × ${b} × ${b}`, 3*a*b**2],
    ["integral", `Integral of ${2*a}x from 0 to ${b}`, `${a} × ${b} × ${b} - 0`, 2*a*b*b/2],
  ] as const;
}
const questions = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => forms(i+2, j+2).map(([mode, text, calculation, value]) =>
  ({ a: i+2, b: j+2, mode, text, calculation, value })))).flat(2);
const byText = new Map<string, (typeof questions)[number]>(questions.map(q => [q.text, q]));
export const functionRegistration: ShapeRegistration = {
  id: "function.value", working: "fractions",
  limits: { coefficient: rangeLimit(2, 9), input: rangeLimit(2, 9), mode: choiceLimit(modes, "any") },
  space: questions.map(q => line(q.text)), cases: [{ name: "all calculations", limits }],
  read(rows) {
    const q = byText.get(expressionIn(rows) ?? "");
    return q ? { answer: key(q.value), widths: { characters: q.text.length }, features: { coefficient: q.a, input: q.b, mode: q.mode },
      steps: (q.mode === "logarithm" ? [`${q.calculation} = ${q.a**q.b}`, `${Array(q.b).fill("1").join(" + ")} = ${q.b}`, String(q.b)] : [`${q.calculation} = ${q.value}`, String(q.value)]).map(said) } : null;
  },
  smallSpaces: [{ name: "one quadratic at two inputs", limits: { coefficient: {min:2,max:2}, input:{min:2,max:3}, mode:"quadratic" }, questions: [line("f(x)=2x^2+1, f(2)"), line("f(x)=2x^2+1, f(3)")] }],
  witnesses: [
    { limit:"coefficient", limits:{...limits, coefficient:{min:2,max:2}}, inside:line("f(x)=2x^2+1, f(2)"), outside:line("f(x)=3x^2+1, f(2)") },
    { limit:"input", limits:{...limits, input:{min:2,max:2}}, inside:line("f(x)=2x^2+1, f(2)"), outside:line("f(x)=2x^2+1, f(3)") },
    { limit:"mode", limits:{...limits, mode:"derivative"}, inside:line("f(x)=2x^2, f'(2)"), outside:line("f(x)=2x^2+1, f(2)") },
  ],
  harder: [{ name:"differentiate before substituting", easier:line("f(x)=2x^2+1, f(2)"), harder:line("f(x)=2x^2, f'(2)") }],
  examples: [{ name:"slope at three", rows:line("f(x)=2x^2, f'(3)"), answer:key(12), steps:["2 × 2 × 3 = 12","12"].map(said) }],
  refusedLimits: [{ name:"unsupported coefficient", raw:{...limits,coefficient:{min:0,max:2}}, problem:"coefficient must be from 2 to 9" }],
  refusedRows: [{ name:"nonremovable denominator", rows:line("lim x->3: 2(x^2-4)/(x-3)") }],
};
