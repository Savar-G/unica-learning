import type { Answer } from "../../contract";
import { evaluate, expressionIn, line, said, simplest } from "../fraction-facts";
import { choiceLimit, onlyLimit, rangeLimit, type LimitRule, type Limits, type Printed, type Rows, type ShapeRegistration } from "../shape-registration";
import type { Range } from "../../shapes/shape";

const WIDE: Limits = { operation: "any", size: { min: 1, max: 20 }, negativeFirst: "allowed", negativeSecond: "allowed", negativeResult: "allowed" };
const each = (texts: string): Rows[] => texts.split(", ").map(line);
const signedAnswer = (value: string): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value }] });
const OPERATION: Readonly<Record<string, string>> = { "+": "add", "-": "subtract", "×": "multiply", "÷": "divide" };

/** The size limit holds for a question when every one of its sized numbers is inside the range. */
const sizeLimit = (): LimitRule => ({
  ...rangeLimit(1, 20),
  allows: (feature, limit) => Array.isArray(feature) && feature.every((n) => typeof n === "number" && n >= (limit as Range).min && n <= (limit as Range).max),
});

/** A printed number: in brackets with a minus sign when it is below 0. */
const NUMBER = String.raw`(\(-[1-9][0-9]*\)|[1-9][0-9]*)`;
const QUESTION = new RegExp(`^${NUMBER} ([-+×÷]) ${NUMBER}$`);
const valueOf = (text: string) => (text.startsWith("(") ? -Number(text.slice(2, -1)) : Number(text));
const bare = (n: number) => (n < 0 ? `(${n})` : String(n));

function read(rows: Rows): Printed | null {
  const expression = expressionIn(rows) ?? "";
  const found = QUESTION.exec(expression);
  if (!found) return null;
  const [a, sign, b] = [valueOf(found[1]), found[2], valueOf(found[3])];
  const exact = evaluate(expression);
  if (!exact || exact[1] < BigInt(0) || exact[0] % exact[1] !== BigInt(0)) return null;
  const answer = simplest(exact);
  const result = Number(answer);
  const sized = sign === "÷" ? [Math.abs(b), Math.abs(result)] : [Math.abs(a), Math.abs(b)];
  if (sized.some((n) => n < 1 || n > 20)) return null;
  return {
    answer: signedAnswer(answer),
    features: { operation: OPERATION[sign], size: sized, negativeFirst: a < 0, negativeSecond: b < 0, negativeResult: result < 0 },
    widths: { characters: Math.max(expression.length, answer.length) },
    steps: [...worked(a, sign, b, answer), answer].map(said),
  };
}

/** The steps of a child: taking away is adding the opposite; a sum of opposite signs is a difference of sizes; a product or quotient of opposite signs is the opposite of the product of sizes. */
function worked(a: number, sign: string, b: number, answer: string): string[] {
  const printed = `${bare(a)} ${sign} ${bare(b)}`;
  if (sign === "-") {
    const sum = `${bare(a)} + ${bare(-b)}`;
    return [`${printed} = ${sum}`, ...worked(a, "+", -b, answer)];
  }
  if (sign === "+") {
    if (a > 0 && b > 0) return [`${printed} = ${answer}`];
    if (a < 0 && b < 0) return [`${printed} = -(${-a} + ${-b})`, `-(${-a} + ${-b}) = ${answer}`];
    const [up, down] = a > 0 ? [a, -b] : [b, -a];
    const middle = up >= down ? `${up} - ${down}` : `-(${down} - ${up})`;
    return [`${printed} = ${middle}`, `${middle} = ${answer}`];
  }
  if (a > 0 && b > 0) return [`${printed} = ${answer}`];
  const sizes = `${Math.abs(a)} ${sign} ${Math.abs(b)}`;
  const middle = a < 0 && b < 0 ? sizes : `-(${sizes})`;
  return [`${printed} = ${middle}`, `${middle} = ${answer}`];
}

const signedRange = (min: number, max: number) => {
  const sizes = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  return [...sizes.map((n) => -n).reverse(), ...sizes];
};
const all = signedRange(1, 20);

export const signedRegistration: ShapeRegistration = {
  id: "int.signed",
  working: "fractions",
  limits: { operation: choiceLimit(["add", "subtract", "multiply", "divide"], "any"), size: sizeLimit(), negativeFirst: onlyLimit(), negativeSecond: onlyLimit(), negativeResult: onlyLimit() },
  read,
  space: ["+", "-", "×", "÷"].flatMap((sign) => all.flatMap((x) => all.map((y) => line(sign === "÷" ? `${bare(x * y)} ÷ ${bare(y)}` : `${bare(x)} ${sign} ${bare(y)}`)))),
  cases: [
    { name: "every question", limits: WIDE },
    { name: "sums of numbers below 0", limits: { ...WIDE, operation: "add", size: { min: 1, max: 9 }, negativeFirst: "only", negativeSecond: "only" } },
    { name: "sums of opposite signs with a result below 0", limits: { ...WIDE, operation: "add", size: { min: 1, max: 12 }, negativeFirst: "only", negativeSecond: "never", negativeResult: "only" } },
    { name: "taking away a number below 0", limits: { ...WIDE, operation: "subtract", negativeSecond: "only" } },
    { name: "products", limits: { ...WIDE, operation: "multiply", size: { min: 2, max: 12 } } },
    { name: "quotients", limits: { ...WIDE, operation: "divide", size: { min: 2, max: 12 } } },
  ],
  smallSpaces: [
    { name: "sums of one", limits: { ...WIDE, operation: "add", size: { min: 1, max: 1 } }, questions: each("(-1) + (-1), (-1) + 1, 1 + (-1), 1 + 1") },
    { name: "quotients of two", limits: { ...WIDE, operation: "divide", size: { min: 2, max: 2 } }, questions: each("4 ÷ (-2), (-4) ÷ 2, (-4) ÷ (-2), 4 ÷ 2") },
    {
      name: "taking away a number below 0 from one below 0, with no result below 0",
      limits: { ...WIDE, operation: "subtract", size: { min: 1, max: 3 }, negativeFirst: "only", negativeSecond: "only", negativeResult: "never" },
      questions: each("(-3) - (-3), (-2) - (-3), (-2) - (-2), (-1) - (-3), (-1) - (-2), (-1) - (-1)"),
    },
  ],
  witnesses: [
    { limit: "operation", limits: { ...WIDE, operation: "add" }, inside: line("(-3) + 5"), outside: line("(-3) - 5") },
    { limit: "operation", limits: { ...WIDE, operation: "divide" }, inside: line("(-15) ÷ 5"), outside: line("(-15) × 5") },
    { limit: "size", limits: { ...WIDE, size: { min: 2, max: 9 } }, inside: line("(-3) + 5"), outside: line("(-3) + 12") },
    { limit: "size", limits: { ...WIDE, size: { min: 2, max: 9 } }, inside: line("(-3) + 5"), outside: line("(-1) + 5") },
    { limit: "size", limits: { ...WIDE, size: { min: 2, max: 9 } }, inside: line("(-24) ÷ 6"), outside: line("(-60) ÷ 6") },
    { limit: "negativeFirst", limits: { ...WIDE, negativeFirst: "never" }, inside: line("3 + (-5)"), outside: line("(-3) + (-5)") },
    { limit: "negativeFirst", limits: { ...WIDE, negativeFirst: "only" }, inside: line("(-3) + 5"), outside: line("3 + 5") },
    { limit: "negativeSecond", limits: { ...WIDE, negativeSecond: "never" }, inside: line("(-3) + 5"), outside: line("(-3) + (-5)") },
    { limit: "negativeSecond", limits: { ...WIDE, negativeSecond: "only" }, inside: line("4 - (-7)"), outside: line("4 - 7") },
    { limit: "negativeResult", limits: { ...WIDE, negativeResult: "never" }, inside: line("(-3) + 5"), outside: line("(-5) + 3") },
    { limit: "negativeResult", limits: { ...WIDE, negativeResult: "only" }, inside: line("(-5) + 3"), outside: line("(-3) + 5") },
  ],
  harder: [
    { name: "a result below 0", easier: line("(-3) + 5"), harder: line("(-5) + 3") },
    { name: "more numbers below 0", easier: line("3 + (-5)"), harder: line("(-3) + (-5)") },
    { name: "a later operation", easier: line("(-3) + 5"), harder: line("(-3) - 5") },
    { name: "larger numbers", easier: line("(-3) + 5"), harder: line("(-13) + 5") },
  ],
  examples: [
    { name: "a sum below 0", rows: line("(-3) + (-5)"), answer: signedAnswer("-8"), steps: ["(-3) + (-5) = -(3 + 5)", "-(3 + 5) = -8", "-8"].map(said) },
    { name: "a sum of opposite signs", rows: line("(-8) + 5"), answer: signedAnswer("-3"), steps: ["(-8) + 5 = -(8 - 5)", "-(8 - 5) = -3", "-3"].map(said) },
    { name: "taking away a number below 0", rows: line("4 - (-7)"), answer: signedAnswer("11"), steps: ["4 - (-7) = 4 + 7", "4 + 7 = 11", "11"].map(said) },
    { name: "a difference of 0", rows: line("3 - 3"), answer: signedAnswer("0"), steps: ["3 - 3 = 3 + (-3)", "3 + (-3) = 3 - 3", "3 - 3 = 0", "0"].map(said) },
    { name: "a product of opposite signs", rows: line("(-6) × 3"), answer: signedAnswer("-18"), steps: ["(-6) × 3 = -(6 × 3)", "-(6 × 3) = -18", "-18"].map(said) },
    { name: "a quotient of two numbers below 0", rows: line("(-24) ÷ (-6)"), answer: signedAnswer("4"), steps: ["(-24) ÷ (-6) = 24 ÷ 6", "24 ÷ 6 = 4", "4"].map(said) },
  ],
  refusedLimits: [
    { name: "not an object", raw: [], problem: "the limits must be an object" },
    { name: "a size of 0", raw: { ...WIDE, size: { min: 0, max: 9 } }, problem: "size must be from 1 to 20" },
    { name: "an unknown operation", raw: { ...WIDE, operation: "power" }, problem: 'operation must be "add" or "subtract" or "multiply" or "divide" or "any"' },
    { name: "a product of two numbers below 0 that is below 0", raw: { ...WIDE, operation: "multiply", negativeFirst: "only", negativeSecond: "only", negativeResult: "only" }, problem: "no question meets these limits" },
    { name: "a limit of another shape", raw: { ...WIDE, bottom: { min: 2, max: 3 } }, problem: 'unknown limit "bottom"' },
  ],
  refusedRows: ([["nothing", []], ["a number below 0 with no brackets", ["-3 + 5=□"]], ["a plus sign on a number", ["(-3) + (+5)=□"]], ["a size of 21", ["(-21) + 5=□"]],
    ["a 0", ["0 + 5=□"]], ["no spaces", ["(-3)+5=□"]], ["a division that is not exact", ["(-7) ÷ 2=□"]], ["a quotient of 30", ["(-60) ÷ 2=□"]],
    ["no answer area", ["(-3) + 5="]], ["two rows", ["(-3) + 5", "=□"]], ["three numbers", ["(-3) + 5 + 2=□"]], ["a fraction", ["(-3/4) + 5=□"]]] as const).map(([name, rows]) => ({ name, rows })),
};
