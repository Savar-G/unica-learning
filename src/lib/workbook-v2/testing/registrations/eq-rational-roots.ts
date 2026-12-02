import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const rows = (d: number, scale = 1) => line(`${scale*d**2}x^2=${scale}, x`);
function read(lines: readonly string[]) {
  const m = /^(\d+)x\^2=([1-4]), x$/.exec(expressionIn(lines) ?? "");
  if (!m) return null;
  const d = Math.sqrt(Number(m[1])/Number(m[2]));
  if (!Number.isInteger(d) || d < 2 || d > 9 || rows(d,Number(m[2]))[0] !== lines[0]) return null;
  const roots = [`-1/${d}`, `1/${d}`], value = roots.join(", ");
  const answer: Answer = { parts: [{ name: "answer", kind: "quadratic-solutions", value }] };
  return { features: { denominator: d, scale: Number(m[2]) }, widths: { characters: Math.max(m[0].length, value.length) }, answer,
    steps: [...roots.map(x => `${m[1]} × (${x}) × (${x}) = ${m[2]}`), value].map(said) };
}
const example = read(rows(2))!;
export const rationalRootsRegistration: ShapeRegistration = {
  id: "eq.rational-roots", working: "fractions", read, limits: { denominator: rangeLimit(2,9), scale: rangeLimit(1,4) },
  space: Array.from({length:8}, (_,i) => [1,2,3,4].map(scale => rows(i+2,scale))).flat(), cases:[{name:"opposite fractional roots",limits:{scale:{min:1,max:4},denominator:{min:2,max:9}}}],
  smallSpaces:[{name:"halves and thirds",limits:{scale:{min:1,max:1},denominator:{min:2,max:3}},questions:[rows(2),rows(3)]}],
  witnesses:[{limit:"scale",limits:{scale:{min:1,max:1},denominator:{min:2,max:9}},inside:rows(2),outside:rows(2,2)},{limit:"denominator",limits:{scale:{min:1,max:1},denominator:{min:2,max:4}},inside:rows(3),outside:rows(5)}],
  harder:[{name:"larger denominator",easier:rows(2),harder:rows(9)}],
  examples:[{name:"opposite halves",rows:rows(2),answer:example.answer,steps:example.steps}],
  refusedLimits:[{name:"integer root",raw:{scale:{min:1,max:1},denominator:{min:1,max:3}},problem:"denominator must be from 2 to 9"}],
  refusedRows:[{name:"irrational roots",rows:line("3x^2=1, x")}],
};
