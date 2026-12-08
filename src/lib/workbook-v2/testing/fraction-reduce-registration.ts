// What the two shapes that reduce a fraction register in the same way; only their worked steps differ.
import { evaluate, expressionIn, fractionAnswer, line as slashLine, lowest, said, simplest } from "./fraction-facts";
import { rangeLimit, type Limits, type Printed, type Rows, type ShapeRegistration } from "./shape-registration";

const line = (expression: string) => slashLine(expression.replaceAll("/", "⁄"));

const WIDE: Limits = { bottom: { min: 4, max: 100 }, factor: { min: 2, max: 50 } };
const each = (texts: string): Rows[] => texts.split(", ").map(line);
const span = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
/** The greatest common factor: the bottom over the bottom in lowest terms. */
const factorOf = (top: number, bottom: number) => bottom / Number(lowest([BigInt(top), BigInt(bottom)])[1]);

/** `working` gives the lines before the answer from the printed top and bottom and their greatest common factor. */
export function reduceRegistration(id: string, working: (top: number, bottom: number, factor: number) => string[], example: readonly string[]): ShapeRegistration {
  function read(rows: Rows): Printed | null {
    const expression = expressionIn(rows)?.replaceAll("⁄", "/") ?? "";
    const found = /^([1-9]\d*)\/([1-9]\d*)$/.exec(expression);
    if (!found) return null;
    const [top, bottom] = [Number(found[1]), Number(found[2])];
    if (bottom < 4 || bottom > 100 || top >= bottom) return null;
    const factor = factorOf(top, bottom);
    if (factor < 2) return null;
    const answer = simplest(evaluate(expression)!);
    return { answer: fractionAnswer("fraction", answer), features: { bottom, factor }, widths: { characters: expression.length }, steps: [...working(top, bottom, factor), answer].map(said) };
  }

  return {
    id,
    working: "fractions",
    limits: { bottom: rangeLimit(4, 100), factor: rangeLimit(2, 50) },
    read,
    space: span(4, 100).flatMap((bottom) => span(2, bottom - 1).filter((top) => factorOf(top, bottom) > 1).map((top) => line(`${top}/${bottom}`))),
    cases: [
      { name: "every question", limits: WIDE },
      { name: "a common factor up to 6", limits: { bottom: { min: 4, max: 60 }, factor: { min: 2, max: 6 } } },
      { name: "a common factor of 7 to 12", limits: { bottom: { min: 14, max: 100 }, factor: { min: 7, max: 12 } } },
      { name: "a common factor over 12", limits: { bottom: { min: 26, max: 100 }, factor: { min: 13, max: 50 } } },
    ],
    smallSpaces: [
      { name: "small bottoms", limits: { bottom: { min: 4, max: 6 }, factor: { min: 2, max: 50 } }, questions: each("2/4, 2/6, 3/6, 4/6") },
      { name: "a common factor of 3", limits: { bottom: { min: 6, max: 9 }, factor: { min: 3, max: 3 } }, questions: each("3/6, 3/9, 6/9") },
    ],
    witnesses: [
      { limit: "bottom", limits: { ...WIDE, bottom: { min: 10, max: 20 } }, inside: line("6/12"), outside: line("6/9") },
      { limit: "bottom", limits: { ...WIDE, bottom: { min: 10, max: 20 } }, inside: line("6/20"), outside: line("6/21") },
      { limit: "factor", limits: { ...WIDE, factor: { min: 2, max: 3 } }, inside: line("6/9"), outside: line("4/8") },
      { limit: "factor", limits: { ...WIDE, factor: { min: 3, max: 6 } }, inside: line("6/9"), outside: line("2/4") },
    ],
    harder: [
      { name: "a larger common factor", easier: line("2/4"), harder: line("3/9") },
      { name: "a larger bottom", easier: line("2/4"), harder: line("2/6") },
    ],
    examples: [
      { name: "a common factor of 12", rows: line("24/36"), answer: fractionAnswer("fraction", "2/3"), steps: [...example, "2/3"].map(said) },
    ],
    refusedLimits: [
      { name: "not an object", raw: [], problem: "the limits must be an object" },
      { name: "a bottom of 3", raw: { ...WIDE, bottom: { min: 3, max: 10 } }, problem: "bottom must be from 4 to 100" },
      { name: "a common factor of 1", raw: { ...WIDE, factor: { min: 1, max: 4 } }, problem: "factor must be from 2 to 50" },
      { name: "a common factor too large for the bottoms", raw: { bottom: { min: 4, max: 20 }, factor: { min: 11, max: 50 } }, problem: "no question meets these limits" },
      { name: "a limit of another shape", raw: { ...WIDE, whole: { min: 1, max: 2 } }, problem: 'unknown limit "whole"' },
    ],
    refusedRows: ([["nothing", []], ["lowest terms already", ["3/4=□"]], ["an improper fraction", ["6/4=□"]], ["a bottom of 101", ["2/102=□"]], ["a bottom past the safe numbers", [`2/${"9".repeat(400)}=□`]], ["a mixed number", ["1 2/4=□"]],
      ["no answer area", ["2/4="]], ["a zero in front", ["02/4=□"]], ["two rows", ["2/4", "=□"]]] as const).map(([name, rows]) => ({ name, rows })),
  };
}
