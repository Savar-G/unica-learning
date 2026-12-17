import { faceTokenText, type Face } from "../contract";
import { gcd, lcm } from "../shapes/fraction";
import { evaluateExpression } from "../shapes/rational-expression";

/*
 * The method line of a generated Solution. Each caption names the steps of the question that it stands beside.
 * A question that no rule here describes gets no caption, and its sheet then gets no generated Solution.
 */

interface Term { whole: number; top: number; bottom: number }
interface Sum { add: boolean; left: Term; right: Term }

/** The steps that a sum or difference of fractions, mixed numbers and whole numbers takes. */
interface SumSteps { rename: 0 | 1 | 2; carry: boolean; borrow: boolean; simplify: boolean }

const plain = (text: string) => text.replaceAll("⁄", "/").replaceAll("−", "-").replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ").trim();

function termOf(text: string): Term | null {
  const whole = /^\d+$/.exec(text);
  if (whole) return { whole: Number(text), top: 0, bottom: 1 };
  const parts = /^(?:(\d+) )?(\d+)\/([1-9]\d*)$/.exec(text);
  return parts && { whole: Number(parts[1] ?? 0), top: Number(parts[2]), bottom: Number(parts[3]) };
}

function sumOf(expression: string): Sum | null {
  const parts = /^([\d/ ]+?)\s*([+-])\s*([\d/ ]+)$/.exec(plain(expression));
  const left = parts && termOf(parts[1]), right = parts && termOf(parts[3].trim());
  return left && right && left.top + right.top > 0 ? { add: parts[2] === "+", left, right } : null;
}

function stepsOf({ add, left, right }: Sum): SumSteps {
  const bottom = left.top && right.top ? lcm(left.bottom, right.bottom) : left.top ? left.bottom : right.bottom;
  const rename = left.top && right.top ? Number(left.bottom !== bottom) + Number(right.bottom !== bottom) : 0;
  const a = left.top * (bottom / left.bottom), b = right.top * (bottom / right.bottom);
  const carry = add && a + b >= bottom, borrow = !add && a < b;
  const top = add ? (a + b) % bottom : a - b + (borrow ? bottom : 0);
  return { rename: rename as 0 | 1 | 2, carry, borrow, simplify: top > 0 && gcd(top, bottom) > 1 };
}

/** The sum or difference without a new bottom number, a carried whole or a borrowed whole. */
function directSum({ add, left, right }: Sum): string {
  const operation = add ? "Add" : "Subtract";
  if (!left.top || !right.top) {
    const other = left.top ? right : left, fraction = left.top ? left : right;
    if (add && !fraction.whole) return "Write the whole and fraction together.";
    return other.whole ? `${operation} the whole numbers. Keep the fraction part.` : "Keep the fraction part.";
  }
  if (left.whole && right.whole) return `${operation} the whole numbers. Then ${operation.toLowerCase()} the top numbers.`;
  if (left.whole || right.whole) return `Keep the whole number. ${operation} the top numbers.`;
  return `${operation} the top numbers. Keep the bottom number.`;
}

/** Captions for one sum or difference, longest first. Each one names every step that the equation takes. */
export function fractionSumCaptions(expression: string, writesBothTops = false): string[] {
  const sum = sumOf(expression);
  if (!sum) return [];
  const steps = stepsOf(sum);
  const operation = sum.add ? "Add." : "Subtract.";
  const end = steps.simplify ? " Simplify." : "";
  if (!steps.rename && !steps.carry && !steps.borrow) {
    return [directSum(sum) + end, `${operation} Keep the bottom number.${end}`].slice(0, sum.left.top && sum.right.top ? 2 : 1);
  }
  const start = writesBothTops ? "Write both top numbers over the common bottom. "
    : steps.rename === 2 ? "Rename both fractions. " : steps.rename === 1 ? "Match bottom numbers. " : "";
  const long = steps.borrow ? "Borrow one whole. Subtract." : steps.carry ? "Add. Carry one whole." : operation;
  const short = steps.borrow ? "Borrow. Subtract." : steps.carry ? "Add. Carry." : operation;
  // "Borrow. Subtract." alone does not say what is borrowed, so it has no short form.
  const captions = steps.borrow && !steps.rename ? [long + end] : [start + long + end, (steps.rename ? "Rename bottoms. " : "") + short + end];
  // Two renamed mixed numbers and their carried whole make the widest equation of a dense panel.
  return steps.rename && steps.carry ? [...captions, "Rename. Add. Carry." + end] : captions;
}

const wholeOperation = /^(\(-?[\d./ ]+\)|-?[\d./ ]+?) ?([+×÷-]) ?(\(-?[\d./ ]+\)|[\d./ ]+)$/;

/** One operation on positive and negative numbers. */
function signedMethod(expression: string): string | undefined {
  const text = plain(expression);
  if (/\^/.test(text)) return `Calculate the power first. Keep the minus sign in front of it.${/ [+-] /.test(text) ? ` Then ${text.includes(" + ") ? "add" : "subtract"}.` : ""}`;
  const parts = wholeOperation.exec(text);
  if (!parts) return undefined;
  const [left, right] = [parts[1], parts[3]].map(term => ({ text: term.replace(/[()]/g, "").trim(), negative: term.includes("-") }));
  const negatives = Number(left.negative) + Number(right.negative);
  const fractions = text.includes("/") && new Set([...text.matchAll(/\/(\d+)/g)].map(([, bottom]) => bottom)).size > 1;
  const start = fractions && /[+-]/.test(parts[2]) ? "Use a common bottom number. " : "";
  if (parts[2] === "×" || parts[2] === "÷") {
    const operation = parts[2] === "×" ? "Multiply" : "Divide";
    if (!negatives) return text.includes("/") ? undefined : `${operation} the numbers. Numbers with the same sign give a positive answer.`;
    return `${operation} the numbers. ${negatives === 2 ? "Two minus signs give a positive answer." : "One minus sign gives a negative answer."}`;
  }
  if (parts[2] === "-") {
    if (negatives) return start + "Change subtraction to adding the opposite number.";
    const reversed = evaluateExpression(`${right.text} - ${left.text}`);
    return reversed && reversed.top > 0 ? start + "Subtract the smaller number from the larger. Write a minus sign." : undefined;
  }
  if (!negatives) return undefined;
  if (negatives === 2) return start + "Add the numbers without their signs. Write a minus sign.";
  if (left.text.replace("-", "") === right.text.replace("-", "")) return "Add the opposite numbers. They make zero.";
  return start + "Subtract without the signs. Use the sign of the number farther from zero.";
}

function decimalMethod(expression: string): string | undefined {
  if (expression.includes("×")) return "Multiply as whole numbers. Then place the decimal point.";
  if (expression.includes("÷")) return "Move both decimal points to divide by a whole number. Then divide.";
  if (expression.includes("+")) return "Line up the decimal points. Add from right to left.";
  return expression.includes("-") ? "Line up the decimal points. Subtract from right to left." : undefined;
}

function decimalAndFractionMethod(expression: string): string | undefined {
  if (isLongCalculation(expression)) {
    if (expression.includes("(")) return "Calculate inside the parentheses first. Then work in order.";
    return /[×÷]/.test(expression) ? "Multiply and divide before you add and subtract. Keep the numbers in the same form."
      : "Write the numbers in the same form. Work from left to right.";
  }
  if (expression.includes("×")) return "Write the decimal as a fraction. Multiply tops and bottoms.";
  if (expression.includes("÷")) return "Write the decimal as a fraction. Multiply by the reciprocal.";
  return `Write both numbers in the same form. Then ${expression.includes("+") ? "add" : "subtract"}.`;
}

function radicalMethod(expression: string): string {
  if (/^\(sqrt\(\d+\)\+sqrt\(\d+\)\)\/sqrt/.test(expression)) return "Divide each root on the top by the root on the bottom. Then add.";
  if (/^\(sqrt\(\d+\)\+\d+\)\(sqrt\(\d+\)-\d+\)$/.test(expression)) return "Square the root and the whole number. Subtract the second from the first.";
  if (expression.includes(")^2")) return "Multiply out the square. Combine the numbers and the same roots.";
  if (expression.includes("×")) return "Multiply the numbers under the roots. Simplify the root.";
  return expression.includes("/") ? "Simplify each part to the same root. Then combine them."
    : "Simplify each root to the same root. Then combine them.";
}

function signedRewriteMethod(expression: string): string {
  if (expression.startsWith("Opposite")) return "Change the sign to write the opposite number.";
  if (expression.includes("left of")) return "Count left from zero. Write a minus sign.";
  if (expression.includes("right of")) return "Count right from zero. Use a positive sign or no sign.";
  return /^-\s*\(/.test(expression) ? "Find the opposite of the number inside. Change its sign." : "Keep the sign of the number.";
}

function collectMethod(expression: string): string {
  if (expression.includes("/")) return "Divide each term on the top by the bottom number.";
  if (/[\d)]\s*\(/.test(expression)) return "Multiply every term in the parentheses by the number in front."
    + (/\)\s*[+-]/.test(expression) ? " Combine the same letters." : "");
  return expression.includes("(") ? "Take away the parentheses. Combine terms with the same letter and power."
    : "Combine the terms with the same letter and power.";
}

/** The methods that the signs of the printed question cannot name. */
const shapeMethods: ReadonlyMap<string, (expression: string) => string | undefined> = new Map([
  ["system.linear", () => "Use the equations to find one letter. Then use its value to find the others in order."],
  ["poly.expand-product", () => "Multiply every term in one bracket by every term in the other. Combine terms with the same letters."],
  ["count.skip", () => "Find the step between two numbers. Use the same step to fill each blank."],
  ["poly.divide-monomial", () => "Divide each term on the top by the bottom. Subtract the powers of the same letter."],
  ["frac.to-improper", () => "Multiply the whole by the bottom. Add the top."],
  ["frac.to-mixed", () => "Divide the top by the bottom. Keep the remainder."],
  ["missing.addend", () => "Subtract the known number from the whole."],
  ["missing.factor", () => "Divide the product by the known factor."],
  ["mul.line-tens-first", () => "Multiply by the tens digit. Then multiply by ten."],
  ["decimal.from-fraction", text => /[+-]/.test(text) ? `Write the fraction as a decimal. Then ${text.includes("+") ? "add" : "subtract"}.`
    : "Divide the top number by the bottom number."],
  ["decimal.to-fraction", text => text.includes("+") ? "Write the decimal as a fraction in simplest form. Keep the whole number."
    : "Write the decimal part over its place value. Simplify."],
  ["decimal.expression", decimalAndFractionMethod],
  ["decimal.column", decimalMethod],
  ["decimal.stack", decimalMethod],
  ["alg.collect-terms", collectMethod],
  ["root.combine", radicalMethod],
  ["int.signed-rewrite", signedRewriteMethod],
  ["eq.linear-exact", () => "Use the same operation on both sides until x is alone."],
  ["eq.literal", () => "Use the same operation on both sides until x is alone."],
  ["eq.fraction-inverse", text => text.includes("value") ? "Use the given number in place of x. Then calculate the left side in order."
    : "Use the opposite operations in reverse order to find x."],
  ["quad.rational-solve", text => `${/[/.]/.test(text) ? "Multiply by a common number to clear the fractions. " : ""}Factor. Make each factor equal to zero.`],
  ["quadratic.formula", () => "Write every term on one side. Use the quadratic formula with both signs of the root."],
  ["inequality.intersection", text => /^x[<>]=?-?\d+ and x/.test(text) ? "Compare the two parts. Keep the numbers common to both."
    : text.includes(" and ") ? "Use opposite operations on each part. Keep the numbers common to both."
    : "Use the same operations on every side until x is alone."],
  ["sys2.two-variable", () => "Combine the equations to remove one letter. Divide to find each value in order."],
]);

/** Two or more operations: naming one of them would leave out the rest of the method. */
export const isLongCalculation = (expression: string): boolean =>
  (expression.match(/(?<=[\d)]\s*)[+−×÷-](?=\s*[\d(])/g) ?? []).length > 1;

const positiveNumbers = /^[\d\s/+×÷()-]+$/;

/** A printed question, without its answer blank. */
export function expressionText(face: Face): string {
  if (face.kind === "column") return plain(face.top + " " + face.sign + " " + face.bottom);
  if (face.kind !== "equation") return "";
  return plain(face.tokens.map(token => "blank" in token ? "" : faceTokenText(token)).join(""));
}

/** The caption that the question itself determines. Whole-number work may still use a step of its shape. */
export function solutionMethodFor(face: Face, shape: string): string | undefined {
  const printed = expressionText(face);
  const method = shapeMethods.get(shape);
  if (method) return method(printed);
  if (face.kind !== "equation") return undefined;
  if (shape.startsWith("lcm.")) return "List the multiples. Find the first number in every list.";
  if (shape.startsWith("frac.rewrite")) return "Multiply the top and bottom by the same factor.";
  const expression = printed.split("=")[0].trim();
  if (shape.startsWith("int.") && !isLongCalculation(expression)) {
    const signed = signedMethod(expression);
    if (signed) return signed;
  }
  // The rules below read positive fractions and whole numbers. A letter, root, power or decimal has another method.
  if (!expression.includes("/") || !positiveNumbers.test(expression)) return undefined;
  if (isLongCalculation(expression)) {
    if (expression.includes("(")) return "Calculate inside the parentheses first. Then work in order.";
    if (!/[×÷]/.test(expression)) return "Use the order of the signs. Add or subtract from left to right.";
    return /[+-]/.test(expression) ? "Use the order of operations. Multiply and divide before you add and subtract."
      : "Use the order of the signs. Multiply or divide from left to right.";
  }
  const [sum] = fractionSumCaptions(expression);
  if (sum) return sum;
  if (expression.includes("÷")) return "Multiply by the reciprocal of the divisor.";
  if (expression.includes("×")) return "Multiply tops and bottoms.";
  return undefined;
}
