import type { AuthoredExample } from "../bank/authored-example";
import { gcd } from "../shapes/fraction";

const action = /\b(?:add|align|borrow|calculate|cancel|carry|change|combine|compare|convert|count|divide|factor|find|goes into|keep|line up|list|multiply|read|reduce|regroup|rename|rewrite|round|simplify|start|subtract|take|use|write)\b/i;
const detail = /\b(?:amount|both numbers|bottom|carry|column|common|decimal|denominator|digit|equal|factor|fraction|group|hundredths?|line|multiple|numerator|ones|opposite|order|parentheses|place|power|reciprocal|remainder|root|same|sign|step|tenths?|tens|top|whole)\w*\b/i;

function statesSolutionMethod(text: string): boolean {
  return action.test(text) && detail.test(text);
}

export function solutionResultProblem(final: string, shape?: string, sum = false): string | null {
  // An equivalent-fraction or improper-fraction question asks for its named form.
  if (shape?.startsWith("frac.rewrite") || shape === "frac.to-improper") return null;
  const fraction = /^(?:([-−]?\d+) )?([-−]?\d+)[/⁄](\d+)(?: [A-Za-z][A-Za-z .-]*)?$/.exec(final.trim());
  if (!fraction) return null;
  const [, whole, numerator, denominator] = fraction;
  const top = Number(numerator.replace("−", "-")), bottom = Number(denominator);
  if (bottom <= 1 || gcd(Math.abs(top), bottom) > 1 || (whole !== undefined && (top <= 0 || top >= bottom))) {
    return "does not end in simplest form";
  }
  return sum && whole === undefined && top > bottom ? "must write a sum above one as a mixed number" : null;
}

export function solutionProblem({ equation, explanation }: AuthoredExample, shape?: string): string | null {
  const zeroStep = /(?:^|[=(+×÷−-])\s*0(?:\.0+)?\s*\+|[+−-]\s*0(?:\.0+)?(?=\s*(?:[)=×÷+−-]|$))/;
  if (zeroStep.test(equation) || zeroStep.test(explanation)) return "contains an addition or subtraction by zero in the working";
  if (!statesSolutionMethod(explanation)) return "needs a caption that states the method";
  const [prompt, ...steps] = equation.split("=");
  return solutionResultProblem(steps.at(-1) ?? "", shape, prompt.includes("+"));
}
