import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const forms = ["rising", "opposite", "halves"] as const;
type Form = typeof forms[number];
interface Limits { form: Form | "any"; x: Range; y: Range }
interface Question { form: Form; a: number; b: number }
const bounds = { min: -4, max: 4 };
const slopes = { rising: [2,1], opposite: [2,-1], halves: [0.5,-0.5] } as const;
const terms = { rising: ["2x","x"], opposite: ["2x","-x"], halves: ["x/2","-x/2"] } as const;
const offset = (n: number) => n === 0 ? "" : n > 0 ? "+"+n : String(n);
function list(limits: Limits) {
  const questions: Question[] = [];
  for (const form of forms.filter(f=>limits.form==="any" || f===limits.form)) {
    const [m,n] = slopes[form];
    for (let x=limits.x.min; x<=limits.x.max; x++) {
      for (let y=limits.y.min; y<=limits.y.max; y++) {
        if (Number.isInteger(m*x)) questions.push({form,a:y-m*x,b:y-n*x});
      }
    }
  }
  return questions;
}
function prompt({form,a,b}: Question) {
  const [first,second] = terms[form];
  return `y=${first}${offset(a)}, y=${second}${offset(b)}; meet at`;
}
function answer({form,a,b}: Question): Answer {
  const [m,n] = slopes[form];
  const x = (b-a)/(m-n), y = m*x+a;
  return {parts:[{name:"answer",kind:"solution-pair",value:`(${x}, ${y})`}]};
}
export const lineIntersections: Shape<Limits, Question> = {
  id:"line.intersections",version:1,answerKind:"solution-pair",
  readLimits: raw=>readLimitsThat<Limits>(readLimitFields(raw,{x:bounds,y:bounds},{form:[...forms,"any"]}), l=>list(l).length),
  ...smallSpace({list,item:question=>({question,answer:answer(question)}),width:q=>prompt(q).length,
    difficulty:q=>Math.abs(q.a)+Math.abs(q.b)}),
  answer,face:q=>expressionFace(prompt(q)),
  steps({form,a,b}) {
    const [m,n] = slopes[form], x = (b-a)/(m-n), y = m*x+a;
    return [`((${b}) - (${a})) ÷ (${m} - (${n})) = ${x}`, `${m} × (${x}) + (${a}) = ${y}`, `(${x}, ${y})`].map(text=>({text,marks:[]}));
  },
  solveAgain(rows) {
    const found = /^y=(2x|x\/2)([+-][1-9]\d?)?, y=(x|-x|-x\/2)([+-][1-9]\d?)?; meet at$/.exec(expressionOf(rows) ?? "");
    if (!found) return null;
    const a=Number(found[2]||0), b=Number(found[4]||0);
    const half=found[1]==="x/2";
    if (half !== (found[3]==="-x/2")) return null;
    const form = half ? "halves" : found[3]==="x" ? "rising" : "opposite";
    for (let x=-4; x<=4; x++) {
      const y=(half ? x/2 : 2*x)+a, other=(half ? -x/2 : found[3]==="x" ? x : -x)+b;
      if (y===other && Number.isInteger(y) && Math.abs(y)<=4) return {
        question:{form,a,b}, answer:{parts:[{name:"answer",kind:"solution-pair",value:`(${x}, ${y})`}]},
      };
    }
    return null;
  },
};
