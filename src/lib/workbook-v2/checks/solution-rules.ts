import type { AuthoredExample } from "../bank/authored-example";
import { BRACKET_SIGN, faceTokenText, tokenText, type Face, type PageModel } from "../contract";
import { gcd } from "../shapes/fraction";
import { PRINTED_ROLES } from "../type-roles";

const action = /\b(?:add|align|borrow|calculate|cancel|carry|change|combine|compare|convert|count|divide|factor|find|goes into|keep|line up|list|multiply|read|reduce|regroup|rename|rewrite|round|simplify|start|subtract|take|use|write)\b/i;
const detail = /\b(?:amount|both numbers|bottom|carry|column|common|decimal|denominator|digit|equal|factor|fraction|group|hundredths?|line|multiple|numerator|ones|opposite|order|parentheses|place|power|reciprocal|remainder|root|same|sign|step|tenths?|tens|top|whole)\w*\b/i;

export function statesSolutionMethod(text: string): boolean {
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

/** Validate the wording that the page actually presents, including projected compact openers. */
export function printedSolutionProblems(pages: readonly PageModel[]): string[] {
  return pages.flatMap(page => page.regions.flatMap(region => {
    if (region.role !== "example") return [];
    const division = region.ink.some(ink => ink.kind === "text" && ink.role === PRINTED_ROLES.exampleMaths && ink.text === BRACKET_SIGN);
    const method = region.ink.flatMap(ink => {
      if (ink.kind === "text" && (ink.role === PRINTED_ROLES.exampleCaption || ink.role === PRINTED_ROLES.exampleStep)) return [ink.text];
      if (division && ink.kind === "flow" && ink.role === PRINTED_ROLES.exampleStep) return ink.tokens.map(tokenText);
      return [];
    }).join(" ");
    return statesSolutionMethod(method) ? [] : ["Sheet " + JSON.stringify(page.sheetId) + ", " + page.side + ", Solution needs a caption that states the method."];
  }));
}

export function solutionMethodFor(face: Face, shape: string): string | undefined {
  if (face.kind !== "equation") return undefined;
  const equation = face.tokens.map(token => "blank" in token ? "" : faceTokenText(token)).join("").split("=")[0];
  if (shape.startsWith("lcm.")) return "List the multiples. Find the first number in every list.";
  if (shape.startsWith("frac.rewrite")) return "Multiply the top and bottom by the same factor.";
  if (shape === "frac.to-improper") return "Multiply the whole number by the bottom number, then add the top number.";
  if (shape === "frac.to-mixed") return "Divide the top number by the bottom number to find the whole part and remainder.";
  if (!equation.includes("/") && !equation.includes("⁄")) return undefined;
  if (/^[^+−×÷-]+[+−-][^+−×÷-]+$/.test(equation)) {
    const bottoms = [...equation.matchAll(/[/⁄](\d+)/g)].map(([, bottom]) => bottom);
    const operation = equation.includes("+") ? "Add" : "Subtract";
    if (bottoms.length === 1 && operation === "Add") return "Add the whole numbers. Keep the fraction part.";
    if (bottoms.length === 1) return "Rewrite one whole using the same bottom number, then subtract.";
    return new Set(bottoms).size > 1
      ? "Use a common bottom number. " + operation + " the top numbers."
      : operation + " the top numbers. Keep the bottom number.";
  }
  if (equation.includes("÷")) return "Change division to multiplication and use the reciprocal of the divisor.";
  if (equation.includes("×")) return "Multiply the top numbers. Then multiply the bottom numbers.";
  return undefined;
}
