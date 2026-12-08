import type { Answer } from "../contract";
import { expressionIn, line, said } from "./fraction-facts";
import { rangeLimit, type ShapeRegistration } from "./shape-registration";

export function lineRegistration(label: "slope" | "y"): ShapeRegistration {
  const bounds = {min:-6,max:6}, limits = {slope:bounds,startY:bounds};
  function rows(m: number, y: number) {
    const x = y < 0 ? -3 : 0;
    return line(`Graph (${x},${y}), (${x+2},${y+2*m}); ${label}`);
  }
  function read(lines: readonly string[]) {
    const text = expressionIn(lines) ?? "";
    const found = /^Graph \((-?\d+),(-?\d+)\), \((-?\d+),(-?\d+)\); (slope|y)$/.exec(text);
    if (!found || found[5] !== label) return null;
    const [a,b,c,d] = found.slice(1,5).map(Number);
    const m = (d-b)/(c-a), intercept = (b*c-d*a)/(c-a);
    if (!Number.isInteger(m) || Math.abs(m)>6 || Math.abs(b)>6 || rows(m,b)[0] !== lines[0]) return null;
    const terms = [m === 0 ? "" : m === -1 ? "-x" : m === 1 ? "x" : m+"x", intercept ? String(intercept) : ""].filter(Boolean);
    const value = label === "slope" ? String(m) : terms.join("+").replace("+-","-") || "0";
    const answer: Answer = {parts:[{name:"answer",kind:label==="slope"?"signed-number":"simplified-expression",value}]};
    const work = [`((${d}) - (${b})) ÷ ((${c}) - (${a})) = ${m}`];
    if (label==="y") work.push(`(${b}) - (${m}) × (${a}) = ${intercept}`);
    return {features:{slope:m,startY:b}, widths:{characters:text.length}, answer, steps:[...work,value].map(said)};
  }
  const example = read(rows(-2,3))!;
  return {
    id:label==="slope"?"graph.line-slope":"line.equation", working:label==="slope"?"fractions":"line-equation",
    read, limits:{slope:rangeLimit(-6,6),startY:rangeLimit(-6,6)},
    space:Array.from({length:13},(_,i)=>Array.from({length:13},(_,j)=>rows(i-6,j-6))).flat(),
    cases:[{name:"integer slopes",limits}],
    smallSpaces:[{name:"two rising lines",limits:{slope:{min:1,max:2},startY:{min:2,max:2}},questions:[rows(1,2),rows(2,2)]}],
    witnesses:[{limit:"slope",limits:{...limits,slope:{min:0,max:2}},inside:rows(1,2),outside:rows(3,2)},
      {limit:"startY",limits:{...limits,startY:{min:0,max:2}},inside:rows(1,2),outside:rows(1,-2)}],
    harder:[{name:"larger changes",easier:rows(1,1),harder:rows(4,4)}],
    examples:[{name:"descending line",rows:rows(-2,3),answer:example.answer,steps:example.steps}],
    refusedRows:[{name:"vertical line",rows:line(`Graph (0,1), (0,2); ${label}`)}],
    refusedLimits:[{name:"oversized slope",raw:{...limits,slope:{min:1,max:7}},problem:"slope must be from -6 to 6"}],
  };
}
