import { evaluate, expressionIn, fractionAnswer, line as slashLine, lowest, said } from "../fraction-facts";
import { rangeLimit, type Limits, type Printed, type Rows, type ShapeRegistration } from "../shape-registration";

const line = (expression: string) => slashLine(expression.replaceAll("/", "⁄"));

const WIDE: Limits = { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 12 } };
const each = (texts: string): Rows[] => texts.split(", ").map(line);
const span = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const isLowest = (top: number, bottom: number) => lowest([BigInt(top), BigInt(bottom)])[1] === BigInt(bottom);

function read(rows: Rows): Printed | null {
  const expression = expressionIn(rows)?.replaceAll("⁄", "/") ?? "";
  const found = /^([1-9]\d*) ([1-9]\d*)\/([1-9]\d*)$/.exec(expression);
  if (!found) return null;
  const [whole, top, bottom] = found.slice(1).map(Number);
  if (bottom < 2 || bottom > 20 || whole > 12 || top >= bottom || !isLowest(top, bottom)) return null;
  const [t, b] = lowest(evaluate(expression)!);
  const answer = `${t}/${b}`, parts = `${whole * bottom}/${bottom} + ${top}/${bottom}`;
  return {
    answer: fractionAnswer("improper-fraction", answer), features: { bottom, whole },
    widths: { characters: Math.max(expression.length, answer.length) }, steps: [`${expression} = ${parts}`, `${parts} = ${answer}`, answer].map(said),
  };
}

export const toImproperRegistration: ShapeRegistration = {
  id: "frac.to-improper",
  working: "fractions",
  limits: { bottom: rangeLimit(2, 20), whole: rangeLimit(1, 12) },
  read,
  space: span(2, 20).flatMap((bottom) => span(1, 12).flatMap((whole) => span(1, bottom - 1).filter((top) => isLowest(top, bottom)).map((top) => line(`${whole} ${top}/${bottom}`)))),
  cases: [
    { name: "every question", limits: WIDE },
    { name: "small bottoms and whole numbers", limits: { bottom: { min: 2, max: 10 }, whole: { min: 1, max: 5 } } },
  ],
  smallSpaces: [
    { name: "one bottom and one whole number", limits: { bottom: { min: 4, max: 4 }, whole: { min: 2, max: 2 } }, questions: each("2 1/4, 2 3/4") },
    { name: "halves and thirds", limits: { bottom: { min: 2, max: 3 }, whole: { min: 1, max: 2 } }, questions: each("1 1/2, 2 1/2, 1 1/3, 1 2/3, 2 1/3, 2 2/3") },
  ],
  witnesses: [
    { limit: "bottom", limits: { ...WIDE, bottom: { min: 3, max: 8 } }, inside: line("2 3/4"), outside: line("2 3/10") },
    { limit: "bottom", limits: { ...WIDE, bottom: { min: 3, max: 8 } }, inside: line("2 2/3"), outside: line("2 1/2") },
    { limit: "whole", limits: { ...WIDE, whole: { min: 2, max: 3 } }, inside: line("2 3/4"), outside: line("4 3/4") },
    { limit: "whole", limits: { ...WIDE, whole: { min: 2, max: 3 } }, inside: line("3 3/4"), outside: line("1 3/4") },
  ],
  harder: [
    { name: "a larger bottom", easier: line("2 1/3"), harder: line("2 1/4") },
    { name: "a larger whole number", easier: line("2 3/4"), harder: line("3 3/4") },
    { name: "a larger top", easier: line("2 1/5"), harder: line("2 3/5") },
  ],
  examples: [
    { name: "a mixed number", rows: line("2 3/4"), answer: fractionAnswer("improper-fraction", "11/4"), steps: ["2 3/4 = 8/4 + 3/4", "8/4 + 3/4 = 11/4", "11/4"].map(said) },
    { name: "a two-digit whole number and denominator", rows: line("12 15/16"), answer: fractionAnswer("improper-fraction", "207/16"), steps: ["12 15/16 = 192/16 + 15/16", "192/16 + 15/16 = 207/16", "207/16"].map(said) },
  ],
  refusedLimits: [
    { name: "not an object", raw: [], problem: "the limits must be an object" },
    { name: "a bottom of 21", raw: { ...WIDE, bottom: { min: 2, max: 21 } }, problem: "bottom must be from 2 to 20" },
    { name: "a whole number of 0", raw: { ...WIDE, whole: { min: 0, max: 4 } }, problem: "whole must be from 1 to 12" },
    { name: "a limit of another shape", raw: { ...WIDE, reduces: "never" }, problem: 'unknown limit "reduces"' },
  ],
  refusedRows: ([["nothing", []], ["a fraction", ["11/4=□"]], ["a fraction not in lowest terms", ["2 2/4=□"]], ["an improper fraction", ["2 5/4=□"]], ["a bottom of 21", ["2 1/21=□"]], ["a bottom of 21 with the printed slash", ["2 1⁄21=□"]],
    ["a whole number of 13", ["13 1/2=□"]], ["no answer area", ["2 3/4="]], ["two spaces", ["2  3/4=□"]], ["two rows", ["2 3/4", "=□"]], ["a whole number alone", ["3=□"]]] as const).map(([name, rows]) => ({ name, rows })),
};
