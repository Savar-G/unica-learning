import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Limits { slope: Range; ordinate: Range }
interface Question { slope: number; ordinate: number }
const bounds = { min: -6, max: 6 };
function list(limits: Limits) {
  const result: Question[] = [];
  for (let slope = limits.slope.min; slope <= limits.slope.max; slope++) {
    for (let ordinate = limits.ordinate.min; ordinate <= limits.ordinate.max; ordinate++) result.push({slope, ordinate});
  }
  return result;
}

function pointSlopeShape(target: "y" | "b"): Shape<Limits, Question> {
  const kind = target === "y" ? "simplified-expression" : "signed-number";
  function answer({ slope, ordinate }: Question): Answer {
    const intercept = ordinate - 2 * slope;
    const term = slope === 1 ? "x" : slope === -1 ? "-x" : slope + "x";
    const constant = intercept > 0 ? "+" + intercept : intercept < 0 ? String(intercept) : "";
    const value = target === "b" || !slope ? String(intercept) : term + constant;
    return { parts: [{name:"answer", kind, value}] };
  }
  const prompt = ({slope, ordinate}: Question) => `Slope ${slope} at (2,${ordinate}); ${target}`;
  return {
    id: target === "y" ? "line.point-slope" : "line.intercept", version:1, answerKind:kind,
    readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw,{slope:bounds,ordinate:bounds},{}), l=>list(l).length),
    ...smallSpace({list, item:question=>({question,answer:answer(question)}), width:q=>prompt(q).length,
      difficulty:q=>Math.abs(q.slope)+Math.abs(q.ordinate)}),
    answer, face:q=>expressionFace(prompt(q)),
    steps(q) {
      const rise = 2*q.slope;
      return [`2 × (${q.slope}) = ${rise}`, `(${q.ordinate}) - (${rise}) = ${q.ordinate-rise}`,answer(q).parts[0].value].map(text=>({text,marks:[]}));
    },
    solveAgain(rows) {
      const match = /^Slope (0|-?[1-6]) at \(2,(0|-?[1-6])\); (y|b)$/.exec(expressionOf(rows) ?? "");
      if (!match || match[3] !== target) return null;
      const slope = Number(match[1]), ordinate = Number(match[2]);
      const b = ordinate - slope - slope;
      const question = {slope,ordinate};
      if (match[3] === "b") return {question,answer:{parts:[{name:"answer",kind:"signed-number",value:String(b)}]}};
      const terms = [];
      if (slope) terms.push(String(slope).replace(/^(-?)1$/,"$1")+"x");
      if (b || !slope) terms.push(String(b));
      return {question,answer:{parts:[{name:"answer",kind:"simplified-expression",value:terms.join("+").replace("+-","-")}]}};
    },
  };
}
export const pointSlope = pointSlopeShape("y");
export const lineIntercept = pointSlopeShape("b");
