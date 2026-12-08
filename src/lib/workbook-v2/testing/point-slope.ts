import type { Answer } from "../contract";
import { expressionIn, line, said } from "./fraction-facts";
import { rangeLimit, type ShapeRegistration } from "./shape-registration";

export function pointSlopeRegistration(label: "b" | "y"): ShapeRegistration {
  const bounds = {min:-6,max:6}, limits = {slope:bounds,ordinate:bounds};
  function rows(m: number, y: number) {
    return line(`Slope ${m} at (2,${y}); ${label}`);
  }
  function read(lines: readonly string[]) {
    const text = expressionIn(lines) ?? "";
    const found = /^Slope (0|-?[1-6]) at \(2,(0|-?[1-6])\); (b|y)$/.exec(text);
    if (!found || found[3] !== label) return null;
    const m = Number(found[1]), b = Number(found[2]);
    const intercept = Array.from({length:37}, (_,i)=>i-18).find(c=>2*m+c===b);
    if (intercept === undefined) return null;
    const terms = [m === 0 ? "" : m === -1 ? "-x" : m === 1 ? "x" : m+"x", intercept ? String(intercept) : ""].filter(Boolean);
    const value = label === "b" ? String(intercept) : terms.join("+").replace("+-","-") || "0";
    const answer: Answer = {parts:[{name:"answer",kind:label==="b"?"signed-number":"simplified-expression",value}]};
    const work = [`2 × (${m}) = ${2*m}`, `(${b}) - (${2*m}) = ${intercept}`];
    return {features:{slope:m,ordinate:b}, widths:{characters:text.length}, answer, steps:[...work,value].map(said)};
  }
  const example = read(rows(-2,3))!;
  return {
    id:label==="b"?"line.intercept":"line.point-slope", working:label==="b"?"fractions":"point-slope",
    read, limits:{slope:rangeLimit(-6,6),ordinate:rangeLimit(-6,6)},
    space:Array.from({length:13},(_,i)=>Array.from({length:13},(_,j)=>rows(i-6,j-6))).flat(),
    cases:[{name:"integer slopes",limits}],
    smallSpaces:[{name:"two rising lines",limits:{slope:{min:1,max:2},ordinate:{min:2,max:2}},questions:[rows(1,2),rows(2,2)]}],
    witnesses:[{limit:"slope",limits:{...limits,slope:{min:0,max:2}},inside:rows(1,2),outside:rows(3,2)},
      {limit:"ordinate",limits:{...limits,ordinate:{min:0,max:2}},inside:rows(1,2),outside:rows(1,-2)}],
    harder:[{name:"larger changes",easier:rows(1,1),harder:rows(4,4)}],
    examples:[{name:"descending line",rows:rows(-2,3),answer:example.answer,steps:example.steps}],
    refusedRows:[{name:"vertical line",rows:line(`Slope 1 at (1,2); ${label}`)}],
    refusedLimits:[{name:"oversized slope",raw:{...limits,slope:{min:1,max:7}},problem:"slope must be from -6 to 6"}],
  };
}
