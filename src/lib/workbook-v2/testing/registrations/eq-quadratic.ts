import type { Answer } from "../../contract";
import type { Range } from "../../shapes/shape";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const signed = (v: number) => v < 0 ? String(v) : `+${v}`;
const rows = (a: number, b: number) => {
  const sum = a + b;
  const linear = sum === -1 ? "+x" : sum === 1 ? "-x" : signed(-sum) + "x";
  return line(`x^2${linear}${signed(a*b)}=0, x`);
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "quadratic-solutions", value }] });
const questions = Array.from({ length: 25 }, (_, i) => Array.from({ length: 25-i }, (_, j) => {
  const a = i-12, b = a+j;
  return { a, b, text: rows(a,b)[0] };
})).flat();
const byText = new Map(questions.map(q => [q.text, q]));
export const quadraticRegistration: ShapeRegistration = {
  id: "eq.quadratic", working: "fractions",
  limits: { roots: { ...rangeLimit(-12,12), allows: (pair, limit) => Array.isArray(pair) && pair.every(x => x >= (limit as Range).min && x <= (limit as Range).max) } },
  read(lines) {
    if (expressionIn(lines) === null) return null;
    const q = byText.get(lines[0]);
    if (!q) return null;
    const roots = q.a === q.b ? [q.a] : [q.a,q.b], value = roots.join(", ");
    return { answer: key(value), features:{roots}, widths:{characters:q.text.length-2}, steps:[
      ...roots.map(x => `(${x}) × (${x}) - (${q.a+q.b}) × (${x}) + (${q.a*q.b}) = 0`), value,
    ].map(said) };
  },
  space: questions.map(q => [q.text]),
  cases:[
    { name:"integer roots", limits:{roots:{min:-7,max:7}} },
    { name:"extended root range", limits:{roots:{min:-12,max:12}} },
  ],
  smallSpaces:[{name:"zero and one",limits:{roots:{min:0,max:1}},questions:[rows(0,0),rows(0,1),rows(1,1)]}],
  witnesses:[{limit:"roots",limits:{roots:{min:0,max:2}},inside:rows(1,2),outside:rows(-1,2)}],
  harder:[{name:"larger coefficients",easier:rows(1,2),harder:rows(3,4)}],
  examples:[{name:"repeated root",rows:rows(2,2),answer:key("2"),steps:["(2) × (2) - (4) × (2) + (4) = 0","2"].map(said)}],
  refusedLimits:[{name:"outside root range",raw:{roots:{min:-13,max:7}},problem:"roots must be from -12 to 12"}],
  refusedRows:[{name:"missing second root outside the range",rows:rows(2,13)}],
};
