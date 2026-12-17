import { lcm } from "../shapes/fraction";
import { evaluateExpression } from "../shapes/rational-expression";
import type { FieldReader } from "./fields";

export interface AuthoredExample {
  equation: string;
  explanation: string;
}

/** The Solution of a story page: the story before its method, and the answer as a sentence after the finished sum. */
export interface WorkedStory extends AuthoredExample { story: string; result: string }
export const isWorkedStory = (example: AuthoredExample): example is WorkedStory => "story" in example && "result" in example;

function trueEquation(equation: string): boolean {
  const common = /^LCM\(([1-9]\d{0,2}(?:, [1-9]\d{0,2}){1,2})\) = ([1-9]\d{0,5})$/.exec(equation);
  if (common) return common[1].split(", ").map(Number).reduce(lcm) === Number(common[2]);

  const terms = equation.replaceAll("−", "-").split(" = ");
  if (terms.length < 2 || terms.length > 6) return false;
  const [first, ...rest] = terms.map(term => evaluateExpression(term));
  return first !== null && rest.every(term => term?.top === first.top && term.bottom === first.bottom);
}

export function readAuthoredExample(r: FieldReader, location: string, raw: unknown): AuthoredExample | null {
  const place = `${location}, authored example`;
  const fields = r.object(place, raw, ["equation", "explanation"]);
  if (!fields) return null;
  const equation = r.text(place, fields, "equation", 70);
  const explanation = r.text(place, fields, "explanation", 125);
  if (!equation || !explanation) return null;
  if (!trueEquation(equation)) {
    r.problem(place, "the written equalities must evaluate to the same value");
    return null;
  }
  return { equation, explanation };
}
