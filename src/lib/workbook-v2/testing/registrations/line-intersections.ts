import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, choiceLimit, type ShapeRegistration } from "../shape-registration";

const systems = [
  {form:"rising", first:"2x", second:"x", m:2, n:1},
  {form:"opposite", first:"2x", second:"-x", m:2, n:-1},
  {form:"halves", first:"x/2", second:"-x/2", m:0.5, n:-0.5},
];
const range = {min:-4,max:4}, limits = {form:"any",x:range,y:range};
const numbers = Array.from({length:9},(_,i)=>i-4);
const signed = (n:number)=>n>0?"+"+n:n<0?String(n):"";
function rows(x:number,y:number,system=systems[0]) {
  return line(`y=${system.first}${signed(y-system.m*x)}, y=${system.second}${signed(y-system.n*x)}; meet at`);
}
function read(lines:readonly string[]) {
  const text = expressionIn(lines) ?? "";
  const match = /^y=([2]?x(?:\/2)?)([+-]\d+)?, y=(-?x(?:\/2)?)([+-]\d+)?; meet at$/.exec(text);
  const s=systems.find(t=>t.first===match?.[1] && t.second===match?.[3]);
  if(!s || !match) return null;
  const a=Number(match[2]||0), b=Number(match[4]||0);
  const y=(s.m*b-s.n*a)/(s.m-s.n), x=(y-a)/s.m;
  if(!numbers.includes(x)||!numbers.includes(y)||rows(x,y,s)[0]!==lines[0]) return null;
  const value=`(${x}, ${y})`, answer:Answer={parts:[{name:"answer",kind:"solution-pair",value}]};
  return {features:{x,y,form:s.form}, widths:{characters:text.length},answer,
    steps:[`((${b}) - (${a})) ÷ (${s.m} - (${s.n})) = ${x}`,`${s.m} × (${x}) + (${a}) = ${y}`,value].map(said)};
}
const example=read(rows(2,3,systems[2]))!;
export const lineIntersectionFacts:ShapeRegistration={
  id:"line.intersections",working:"fractions",limits:{x:rangeLimit(-4,4),y:rangeLimit(-4,4),form:choiceLimit(systems.map(s=>s.form),"any")},read,
  space:systems.flatMap(s=>numbers.filter(x=>Number.isInteger(s.m*x)).flatMap(x=>numbers.map(y=>rows(x,y,s)))),
  cases:[{name:"three slope pairs",limits}],
  smallSpaces:[{name:"two adjacent ordinates",limits:{form:"rising",x:{min:1,max:1},y:{min:1,max:2}},questions:[rows(1,1),rows(1,2)]}],
  witnesses:[{limit:"x",limits:{...limits,x:{min:1,max:1}},inside:rows(1,1),outside:rows(2,1)},
    {limit:"y",limits:{...limits,y:{min:1,max:1}},inside:rows(1,1),outside:rows(1,2)},
    {limit:"form",limits:{...limits,form:"rising"},inside:rows(2,1),outside:rows(2,1,systems[1])}],
  harder:[{name:"larger constants",easier:rows(0,0),harder:rows(-3,2)}],
  examples:[{name:"fractional coefficients",rows:rows(2,3,systems[2]),answer:example.answer,steps:example.steps}],
  refusedLimits:[{name:"outside grid",raw:{...limits,x:{min:0,max:5}},problem:"x must be from -4 to 4"}],
  refusedRows:[{name:"parallel lines",rows:line("y=2x+1, y=2x-3; meet at")}],
};
