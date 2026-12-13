import type { AuthoredExample } from "../bank/authored-example";
import { faceTokenText, type Face, type PageModel } from "../contract";
import { gcd } from "../shapes/fraction";
import { PRINTED_ROLES } from "../type-roles";

const action = /\b(?:add|align|borrow|calculate|cancel|carry|change|combine|compare|convert|count|divide|factor|find|keep|line up|list|multiply|read|reduce|regroup|rename|rewrite|round|simplify|start|subtract|take|use|write)\b/i;
const detail = /\b(?:both numbers|bottom|carry|column|common|decimal|denominator|digit|equal|factor|fraction|group|hundredths?|line|multiple|numerator|ones|opposite|order|parentheses|place|power|reciprocal|remainder|root|same|sign|step|tenths?|tens|top|whole)\w*\b/i;
const simplifying = /\b(?:simplif\w*|reduc\w*|lowest terms)\b/i;

export function statesSolutionMethod(text: string): boolean {
  return action.test(text) && detail.test(text);
}

export function solutionResultProblem(topic: string, final: string): string | null {
  if (!simplifying.test(topic)) return null;
  const fraction = /(?:^| )(\d+)[/⁄](\d+)$/.exec(final.trim());
  return fraction && (Number(fraction[2]) === 1 || gcd(Number(fraction[1]), Number(fraction[2])) > 1)
    ? "does not end in simplest form" : null;
}

export function solutionProblem(topic: string, { equation, explanation }: AuthoredExample): string | null {
  if (!statesSolutionMethod(explanation)) return "needs a caption that states the method";
  return solutionResultProblem(topic, equation.split("=").at(-1) ?? "");
}

/** Validate the wording that the page actually presents, including projected compact openers. */
export function printedSolutionProblems(pages: readonly PageModel[]): string[] {
  return pages.flatMap(page => page.regions.flatMap(region => {
    if (region.role !== "example") return [];
    const method = region.ink.flatMap(ink =>
      ink.kind === "text" && (ink.role === PRINTED_ROLES.exampleCaption || ink.role === PRINTED_ROLES.exampleStep)
        ? [ink.text] : []).join(" ");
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
    return new Set(bottoms).size > 1
      ? "Use a common bottom number. " + operation + " the top numbers."
      : operation + " the top numbers. Keep the bottom number.";
  }
  if (equation.includes("÷")) return "Change division to multiplication and use the reciprocal of the divisor.";
  if (equation.includes("×")) return "Multiply the top numbers. Then multiply the bottom numbers.";
  return undefined;
}
