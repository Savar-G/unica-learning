import type { AuthoredExample } from "../bank/authored-example";
import { BRACKET_SIGN, faceTokenText, tokenText, type Face, type PageModel } from "../contract";
import { gcd } from "../shapes/fraction";
import { evaluateExpression } from "../shapes/rational-expression";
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

const fractionTerm = "(?:[1-9]\\d* )?(\\d+)/([1-9]\\d*)";
const renaming = new RegExp("^" + fractionTerm + " [+-] " + fractionTerm + "$");
const regroupedDifference = new RegExp("^" + fractionTerm + " - ");
const convertedProduct = /^[1-9]\d*\/[1-9]\d* × [1-9]\d*\/[1-9]\d*$/;
const mixedTerm = "(?:(\\d+) )?(\\d+)/([1-9]\\d*)";
const fractionPair = new RegExp("^" + mixedTerm + " ([+-]) " + mixedTerm + "$");

export const isMixedProductForm = (form: string) =>
  form === "product-fraction-mixed-to-mixed" || form === "product-fraction-whole-to-mixed";

function mixedProductProblem(prompt: string, middle: readonly string[], final: string): string | null {
  const converted = middle[0]?.split(" × ");
  const factors = prompt.split(" × ");
  const rawFactor = (factor: string) => {
    const parts = new RegExp("^" + mixedTerm + "$").exec(factor);
    if (!parts) return factor + "/1";
    const [, whole, top, bottom] = parts;
    return (Number(whole ?? 0) * Number(bottom) + Number(top)) + "/" + bottom;
  };
  if (factors.length !== 2 || converted?.length !== 2 || !factors.every((factor, index) => rawFactor(factor) === converted[index])) {
    return "must show the input factors converted to fractions before multiplying";
  }
  const product = fractionTotal(middle.at(-1) ?? "");
  const result = evaluateExpression(prompt);
  if (!product || product.whole || product.top <= product.bottom || !result ||
    product.top * result.bottom !== result.top * product.bottom) {
    return "must show the equivalent improper product before converting it to a mixed number";
  }
  const mixed = /^[1-9]\d* \d+\/[1-9]\d*$/.test(final);
  const value = mixed && evaluateExpression(final);
  if (!value || value.top !== result.top || value.bottom !== result.bottom || solutionResultProblem(final)) {
    return "must finish the improper product as an equivalent mixed number in simplest form";
  }
  return null;
}

function pairedFractions(term: string) {
  const match = fractionPair.exec(term);
  if (!match) return null;
  const [, leftWhole, leftTop, leftBottom, sign, rightWhole, rightTop, rightBottom] = match;
  const operand = (whole: string | undefined, top: string, bottom: string) =>
    ({ whole: Number(whole ?? 0), top: Number(top), bottom: Number(bottom) });
  return { sign, left: operand(leftWhole, leftTop, leftBottom), right: operand(rightWhole, rightTop, rightBottom) };
}

function fractionTotal(term: string) {
  const sum = /^(?:(\d+) \+ )?(\d+)\/([1-9]\d*)$/.exec(term);
  return sum && { whole: Number(sum[1] ?? 0), top: Number(sum[2]), bottom: Number(sum[3]) };
}

function twoRenameProblem(form: string, prompt: string, middle: readonly string[]): string | null {
  const original = pairedFractions(prompt);
  const renameIndex = middle.findIndex(term => {
    const aligned = pairedFractions(term);
    if (!original || !aligned || original.sign !== aligned.sign || aligned.left.bottom !== aligned.right.bottom) return false;
    return (["left", "right"] as const).every(side => {
      const before = original[side], after = aligned[side];
      return before.whole === after.whole && before.bottom !== after.bottom && before.top * after.bottom === after.top * before.bottom;
    });
  });
  if (renameIndex < 0) return "must show both operands rewritten over their common denominator";
  const aligned = pairedFractions(middle[renameIndex])!;
  const afterRename = middle.slice(renameIndex + 1);
  if (form.endsWith("-and-carry") && !afterRename.some(term => {
    const sum = fractionTotal(term);
    return sum && sum.whole === aligned.left.whole + aligned.right.whole
      && sum.top === aligned.left.top + aligned.right.top && sum.bottom === aligned.left.bottom && sum.top >= sum.bottom;
  })) return "must show the fraction total after rewriting both operands and before carrying the whole";
  if (form.endsWith("-and-borrow") && !afterRename.some(term => {
    const borrowed = pairedFractions(term);
    return borrowed?.sign === "-" && borrowed.left.whole === aligned.left.whole - 1
      && borrowed.left.top === aligned.left.top + aligned.left.bottom && borrowed.left.bottom === aligned.left.bottom
      && borrowed.right.whole === aligned.right.whole && borrowed.right.top === aligned.right.top && borrowed.right.bottom === aligned.right.bottom;
  })) return "must show the borrowed whole after rewriting both operands and before subtracting";
  return null;
}

/** The worked equation must show the operation that distinguishes the form. */
export function solutionTransitionProblem(equation: string, forms: readonly string[]): string | null {
  const [prompt, ...steps] = equation.replaceAll("⁄", "/").replaceAll("−", "-").split(/\s*=\s*/);
  const middle = steps.slice(0, -1);
  for (const form of forms) {
    if (isMixedProductForm(form)) {
      const problem = mixedProductProblem(prompt, middle, steps.at(-1) ?? "");
      if (problem) return problem;
    }
    if (form.startsWith("rewrite-both-")) {
      const problem = twoRenameProblem(form, prompt, middle);
      if (problem) return problem;
    }
    const carryWithFraction = form.endsWith("-carry-with-fraction");
    if ((carryWithFraction || form.endsWith("-mixed-carry")) && !middle.some(term => {
      const sum = fractionTotal(term);
      return sum !== null && sum.top >= sum.bottom + Number(carryWithFraction);
    })) return "must show the fraction total before carrying the whole";
    if ((form.startsWith("borrow-") || form === "fraction-borrow") && !middle.some(term => {
      const left = regroupedDifference.exec(term);
      return left !== null && Number(left[1]) >= Number(left[2]);
    })) return "must show the borrowed whole in the numerator before subtracting";
    if ((form.startsWith("rewrite-") && (form.endsWith("-add") || form.endsWith("-subtract")) || form === "add-with-two-rewrite-boxes")
      && !middle.some(term => {
        const pair = renaming.exec(term);
        return pair !== null && pair[2] === pair[4];
      })) return "must show the operands over their common denominator";
    if ((form.startsWith("quotient-") || form.startsWith("product-") && form !== "product-fraction-fraction")
      && !middle.some(term => convertedProduct.test(term))) return "must show the converted fractions in the product";
  }
  return null;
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

/** The methods that the signs of the printed question cannot name. */
const shapeMethods: ReadonlyMap<string, string> = new Map([
  ["system.linear", "Use the equations to find one letter. Then use its value to find the others in order."],
  ["poly.expand-product", "Multiply every term in one bracket by every term in the other. Combine terms with the same letters."],
  ["count.skip", "Find the step between two numbers. Use the same step to fill each blank."],
  ["decimal.from-fraction", "Divide the top number by the bottom number."],
  ["poly.divide-monomial", "Divide each term on the top by the bottom. Subtract the powers of the same letter."],
]);

/** Two or more operations: naming one of them would leave out the rest of the method. */
export const isLongCalculation = (expression: string): boolean =>
  (expression.match(/(?<=[\d)]\s*)[+−×÷-](?=\s*[\d(])/g) ?? []).length > 1;

export function solutionMethodFor(face: Face, shape: string): string | undefined {
  const method = shapeMethods.get(shape);
  if (method) return method;
  if (face.kind !== "equation") return undefined;
  const equation = face.tokens.map(token => "blank" in token ? "" : faceTokenText(token)).join("").split("=")[0];
  if (shape.startsWith("lcm.")) return "List the multiples. Find the first number in every list.";
  if (shape.startsWith("frac.rewrite")) return "Multiply the top and bottom by the same factor.";
  if (shape === "frac.to-improper") return "Multiply the whole by the bottom. Add the top.";
  if (shape === "frac.to-mixed") return "Divide the top by the bottom. Keep the remainder.";
  if (!equation.includes("/") && !equation.includes("⁄")) return undefined;
  if (isLongCalculation(equation)) {
    return equation.includes("(") ? "Calculate inside the parentheses first. Then work in order."
      : "Use the order of operations. Multiply and divide before you add and subtract.";
  }
  if (/^[^+−×÷-]+[+−-][^+−×÷-]+$/.test(equation)) {
    const bottoms = [...equation.matchAll(/[/⁄](\d+)/g)].map(([, bottom]) => bottom);
    const operation = equation.includes("+") ? "Add" : "Subtract";
    if (bottoms.length === 1 && operation === "Add") return "Add the whole numbers. Keep the fraction part.";
    if (bottoms.length === 1) return "Rewrite one whole using the same bottom number, then subtract.";
    return new Set(bottoms).size > 1
      ? "Use a common bottom number. " + operation + " the top numbers."
      : operation + " the top numbers. Keep the bottom number.";
  }
  if (equation.includes("÷")) return "Multiply by the reciprocal of the divisor.";
  if (equation.includes("×")) return "Multiply tops and bottoms.";
  return undefined;
}
