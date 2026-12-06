import { line, said } from "../fraction-facts";
import { rangeLimit, wholeAnswer, type Rows, type ShapeRegistration } from "../shape-registration";

const paper = (comparison: string) => line(`Greatest integer with ${comparison}`);
const known = new Map<string, { rows: Rows; printed: NonNullable<ReturnType<ShapeRegistration["read"]>> }>();
for (const coefficient of [2, 4]) {
  for (const rightSide of [1, 3, 5, 7, 9, 11, 13, 15, 17]) {
    const rows = paper(`${coefficient}x<${rightSide}`);
    const validIntegers = Array.from({ length: 9 }, (_, x) => x).filter(x => coefficient * x < rightSide);
    const greatest = validIntegers.length - 1;
    const boundary = rightSide / coefficient;
    known.set(rows[0], { rows, printed: {
      answer: wholeAnswer(String(greatest)),
      features: { rightSide },
      widths: { prompt: rows[0].length },
      steps: [`${rightSide} ÷ ${coefficient} = ${boundary}`, `${boundary} - ${boundary - greatest} = ${greatest}`, String(greatest)].map(said),
    } });
  }
}

const rightSide = { min: 1, max: 17 };
const narrow = { min: 13, max: 13 };
const example = paper("4x<13");
const zero = paper("2x<1");

export const inequalityGreatestIntegerRegistration: ShapeRegistration = {
  id: "inequality.greatest-integer",
  working: "fractions",
  limits: { rightSide: rangeLimit(1, 17) },
  read: rows => rows.length === 1 ? known.get(rows[0])?.printed ?? null : null,
  space: Array.from(known.values(), ({ rows }) => rows),
  cases: [{ name: "positive nonintegral upper bounds", limits: { rightSide } }],
  smallSpaces: [{
    name: "one odd right side and two even coefficients",
    limits: { rightSide: narrow },
    questions: [paper("2x<13"), example],
  }],
  witnesses: [{ limit: "rightSide", limits: { rightSide: narrow }, inside: example, outside: zero }],
  harder: [{ name: "a larger right side and coefficient", easier: zero, harder: example }],
  examples: [
    { name: "take the whole number below the boundary", rows: example, answer: wholeAnswer("3"),
      steps: ["13 ÷ 4 = 3.25", "3.25 - 0.25 = 3", "3"].map(said) },
    { name: "zero is the greatest integer below one half", rows: zero, answer: wholeAnswer("0"),
      steps: ["1 ÷ 2 = 0.5", "0.5 - 0.5 = 0", "0"].map(said) },
  ],
  refusedLimits: [
    { name: "an even right side has no questions", raw: { rightSide: { min: 8, max: 8 } }, problem: "no question meets these limits" },
  ],
  refusedRows: [
    { name: "keep the question strict", rows: paper("4x<=13") },
    { name: "keep the boundary nonintegral", rows: paper("2x<12") },
    { name: "invalid coefficient", rows: paper("3x<13") },
    { name: "outside the range", rows: paper("4x<19") },
  ],
};
