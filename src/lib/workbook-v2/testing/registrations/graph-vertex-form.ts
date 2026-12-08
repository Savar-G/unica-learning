import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const range = { min: -4, max: 4 };
const limits = { x: range, y: range, twiceScale: range };
const numbers = Array.from({ length: 9 }, (_, i) => i - 4);
function rows(x: number, y: number, twiceScale: number) {
  const scale = Math.abs(twiceScale);
  const numerator = scale % 2 ? scale : scale / 2;
  const coefficient = (twiceScale < 0 ? "-" : "") + (numerator === 1 ? "" : numerator);
  const base = x ? "(x" + (x > 0 ? "-" : "+") + Math.abs(x) + ")" : "x";
  const constant = y === 0 ? "" : y < 0 ? String(y) : "+" + y;
  return line(`Graph y=${coefficient}${base}^2${scale % 2 ? "/2" : ""}${constant}; vertex`);
}
function read(lines: readonly string[]) {
  const text = expressionIn(lines) ?? "";
  const m = /^Graph y=(-?\d*)(?:\(x([+-]\d+)\)|x)\^2(\/2)?([+-]\d+)?; vertex$/.exec(text);
  if (!m) return null;
  const a = (m[1] === "-" ? -1 : Number(m[1] || 1)) / (m[3] ? 2 : 1);
  const height = (n: number) => a * (n + Number(m[2] || 0))**2 + Number(m[4] || 0);
  const x = numbers.find(n => height(n+1) === height(n-1));
  if (x === undefined || !a || !numbers.includes(2*a)) return null;
  const y = height(x);
  if (!numbers.includes(y) || rows(x,y,2*a)[0] !== lines[0]) return null;
  const value = `(${x}, ${y})`;
  const answer: Answer = { parts: [{ name: "answer", kind: "solution-pair", value }] };
  return { features: { x,y,twiceScale:2*a }, widths: { characters:text.length }, answer,
    steps:[`0 - (${-x}) = ${x}`, `(${2*a}) ÷ 2 × 0 + (${y}) = ${y}`, value].map(said) };
}
const example = read(rows(-2,1,-3))!;
export const vertexFormRegistration: ShapeRegistration = {
  id:"graph.vertex-form", working:"fractions", read, limits:{x:rangeLimit(-4,4), y:rangeLimit(-4,4), twiceScale:rangeLimit(-4,4)},
  space:numbers.flatMap(x=>numbers.flatMap(y=>numbers.filter(n=>n!==0).map(n=>rows(x,y,n)))),
  cases:[{name:"scaled and translated",limits}],
  smallSpaces:[{name:"opposite half scales",limits:{x:{min:0,max:0},y:{min:0,max:0},twiceScale:{min:-1,max:1}},questions:[rows(0,0,-1),rows(0,0,1)]}],
  witnesses:[
    {limit:"x",limits:{...limits,x:{min:0,max:1}},inside:rows(1,1,1),outside:rows(2,1,1)},
    {limit:"y",limits:{...limits,y:{min:0,max:1}},inside:rows(1,1,1),outside:rows(1,2,1)},
    {limit:"twiceScale",limits:{...limits,twiceScale:{min:1,max:2}},inside:rows(1,1,1),outside:rows(1,1,-1)},
  ],
  harder:[{name:"larger translation",easier:rows(1,0,2),harder:rows(3,2,2)}],
  examples:[{name:"downward opening",rows:rows(-2,1,-3),answer:example.answer,steps:example.steps}],
  refusedLimits:[{name:"zero scale",raw:{...limits,twiceScale:{min:0,max:0}},problem:"no question meets these limits"}],
  refusedRows:[{name:"linear function",rows:line("Graph y=2x+3; vertex")}],
};
