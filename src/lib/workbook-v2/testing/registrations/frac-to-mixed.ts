import { evaluate, expressionIn, fractionAnswer, line as slashLine, lowest, said, simplest } from "../fraction-facts";
import { onlyLimit, rangeLimit, type Limits, type Printed, type Rows, type ShapeRegistration } from "../shape-registration";

const line = (expression: string) => slashLine(expression.replaceAll("/", "⁄"));

const WIDE: Limits = { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 12 }, wholeAnswer: "allowed", reduces: "allowed" };
const each = (texts: string): Rows[] => texts.split(", ").map(line);
const span = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);

function read(rows: Rows): Printed | null {
  const expression = expressionIn(rows)?.replaceAll("⁄", "/") ?? "";
  const found = /^([1-9]\d*)\/([1-9]\d*)$/.exec(expression);
  if (!found) return null;
  const [top, bottom] = [Number(found[1]), Number(found[2])];
  const [whole, rest] = [Math.floor(top / bottom), top % bottom];
  if (bottom < 2 || bottom > 20 || whole < 1 || whole > 12) return null;
  const answer = simplest(evaluate(expression)!);
  const reduces = rest > 0 && lowest([BigInt(rest), BigInt(bottom)])[1] !== BigInt(bottom);
  const parts = `${whole * bottom}/${bottom} + ${rest}/${bottom}`, mixed = `${whole} ${rest}/${bottom}`;
  const steps = rest === 0
    ? [`${expression} = ${top} ÷ ${bottom}`, `${top} ÷ ${bottom} = ${whole}`, answer]
    : [`${expression} = ${parts}`, `${parts} = ${mixed}`, ...(reduces ? [`${mixed} = ${answer}`] : []), answer];
  return {
    answer: fractionAnswer("fraction", answer), features: { bottom, whole, wholeAnswer: rest === 0, reduces },
    widths: { characters: Math.max(expression.length, answer.length) }, steps: steps.map(said),
  };
}

export const toMixedRegistration: ShapeRegistration = {
  id: "frac.to-mixed",
  working: "fractions",
  limits: { bottom: rangeLimit(2, 20), whole: rangeLimit(1, 12), wholeAnswer: onlyLimit(), reduces: onlyLimit() },
  read,
  space: span(2, 20).flatMap((bottom) => span(1, 12).flatMap((whole) => span(0, bottom - 1).map((rest) => line(`${whole * bottom + rest}/${bottom}`)))),
  cases: [
    { name: "every question", limits: WIDE },
    { name: "small bottoms, a fraction left in lowest terms", limits: { ...WIDE, bottom: { min: 2, max: 10 }, whole: { min: 1, max: 5 }, wholeAnswer: "never", reduces: "never" } },
    { name: "whole numbers only", limits: { ...WIDE, wholeAnswer: "only" } },
    { name: "a fraction left that must be reduced", limits: { ...WIDE, reduces: "only" } },
  ],
  smallSpaces: [
    { name: "one bottom and one whole number", limits: { ...WIDE, bottom: { min: 4, max: 4 }, whole: { min: 2, max: 2 } }, questions: each("8/4, 9/4, 10/4, 11/4") },
    { name: "whole numbers of two bottoms", limits: { ...WIDE, bottom: { min: 2, max: 3 }, whole: { min: 1, max: 2 }, wholeAnswer: "only" }, questions: each("2/2, 4/2, 3/3, 6/3") },
    { name: "a fraction left that must be reduced", limits: { ...WIDE, bottom: { min: 2, max: 6 }, whole: { min: 1, max: 1 }, reduces: "only" }, questions: each("6/4, 8/6, 9/6, 10/6") },
  ],
  witnesses: [
    { limit: "bottom", limits: { ...WIDE, bottom: { min: 3, max: 8 } }, inside: line("11/4"), outside: line("11/9") },
    { limit: "bottom", limits: { ...WIDE, bottom: { min: 3, max: 8 } }, inside: line("7/3"), outside: line("5/2") },
    { limit: "whole", limits: { ...WIDE, whole: { min: 1, max: 3 } }, inside: line("11/4"), outside: line("17/4") },
    { limit: "whole", limits: { ...WIDE, whole: { min: 2, max: 3 } }, inside: line("11/4"), outside: line("7/4") },
    { limit: "wholeAnswer", limits: { ...WIDE, wholeAnswer: "never" }, inside: line("11/4"), outside: line("12/4") },
    { limit: "wholeAnswer", limits: { ...WIDE, wholeAnswer: "only" }, inside: line("12/4"), outside: line("11/4") },
    { limit: "reduces", limits: { ...WIDE, reduces: "never" }, inside: line("11/4"), outside: line("10/4") },
    { limit: "reduces", limits: { ...WIDE, reduces: "only" }, inside: line("10/4"), outside: line("11/4") },
  ],
  harder: [
    { name: "a fraction left", easier: line("12/4"), harder: line("11/4") },
    { name: "a fraction left that must be reduced", easier: line("11/4"), harder: line("10/4") },
    { name: "a larger bottom", easier: line("7/5"), harder: line("7/6") },
    { name: "a larger whole number", easier: line("7/3"), harder: line("10/3") },
  ],
  examples: [
    { name: "a mixed number", rows: line("11/4"), answer: fractionAnswer("fraction", "2 3/4"), steps: ["11/4 = 8/4 + 3/4", "8/4 + 3/4 = 2 3/4", "2 3/4"].map(said) },
    { name: "a mixed number to reduce", rows: line("10/4"), answer: fractionAnswer("fraction", "2 1/2"), steps: ["10/4 = 8/4 + 2/4", "8/4 + 2/4 = 2 2/4", "2 2/4 = 2 1/2", "2 1/2"].map(said) },
    { name: "a whole number", rows: line("12/4"), answer: fractionAnswer("fraction", "3"), steps: ["12/4 = 12 ÷ 4", "12 ÷ 4 = 3", "3"].map(said) },
  ],
  refusedLimits: [
    { name: "not an object", raw: [], problem: "the limits must be an object" },
    { name: "a bottom of 1", raw: { ...WIDE, bottom: { min: 1, max: 4 } }, problem: "bottom must be from 2 to 20" },
    { name: "a whole number of 0", raw: { ...WIDE, whole: { min: 0, max: 4 } }, problem: "whole must be from 1 to 12" },
    { name: "an unknown word", raw: { ...WIDE, reduces: "sometimes" }, problem: 'reduces must be "never" or "allowed" or "only"' },
    { name: "a whole answer that must be reduced", raw: { ...WIDE, wholeAnswer: "only", reduces: "only" }, problem: "no question meets these limits" },
    { name: "a limit of another shape", raw: { ...WIDE, factor: { min: 2, max: 3 } }, problem: 'unknown limit "factor"' },
  ],
  refusedRows: ([["nothing", []], ["a proper fraction", ["3/4=□"]], ["a bottom of 21", ["22/21=□"]], ["a bottom of 21 with the printed slash", ["22⁄21=□"]], ["a bottom of 1", ["11/1=□"]], ["a whole number of 13", ["53/4=□"]],
    ["a mixed number", ["2 3/4=□"]], ["no answer area", ["11/4="]], ["a zero in front", ["011/4=□"]], ["two rows", ["11/4", "=□"]], ["a sum", ["1/4+11/4=□"]], ["a decimal", ["2.75=□"]]] as const).map(([name, rows]) => ({ name, rows })),
};
