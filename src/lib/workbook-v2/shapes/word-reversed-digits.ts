import { answerLine, type Answer, type FieldsFace } from "../contract";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Puzzle {
  object: string;
  sum: number;
  difference: number;
  combinedTotal?: true;
}
interface Limits { puzzles: Puzzle[] }

const objectName = /^[a-z]+(?: [a-z]+){0,2}$/;
const labels = ["Tens digit", "Ones digit"];
const names = ["blank-1", "blank-2"];
const fits = (n: unknown, low: number, high: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= low && n <= high;

function digits({ sum, difference }: Puzzle): [number, number] | null {
  const tens = (sum - difference / 9) / 2;
  const ones = sum - tens;
  return fits(tens, 1, 9) && fits(ones, 1, 9) ? [tens, ones] : null;
}

function readPuzzle(raw: unknown): Puzzle | null {
  if (!isRecord(raw) || Object.keys(raw).length !== (raw.combinedTotal === true ? 4 : 3)) return null;
  const { object, sum, difference, combinedTotal } = raw;
  if (typeof object !== "string" || object.length > 26 || !objectName.test(object) ||
      !fits(sum, 3, 17) || !fits(difference, -72, 72) || !difference ||
      (combinedTotal !== undefined && combinedTotal !== true)) return null;
  return { object, sum, difference, ...(combinedTotal && { combinedTotal }) };
}

const key = (values: readonly number[]): Answer => ({
  parts: values.map((value, i) => ({ name: names[i], kind: "digit", value: String(value) })),
});
const answer = (question: Puzzle) => key(digits(question)!);

function face({ object, sum, difference, combinedTotal }: Puzzle): FieldsFace {
  const prompt = [
    combinedTotal ? `A two-digit number on the ${object} and its reversal add to ${11 * sum}.`
      : `There is a two-digit number on the ${object}. Its digits add up to ${sum}.`,
    `The reversed number is ${Math.abs(difference)} ${difference > 0 ? "greater" : "less"} than the original.`,
    "What are the original tens and ones digits?",
  ].join(" ");
  return { kind: "fields", prompt, rows: labels.map((label, i) => ({ label, blank: names[i] })) };
}

const printed = /^There is a two-digit number on the ([a-z ]+)\. Its digits add up to ([1-9]\d?)\. The reversed number is ([1-9]\d?) (greater|less) than the original\. What are the original tens and ones digits\?$/;
const printedCombined = /^A two-digit number on the ([a-z ]+) and its reversal add to ([1-9]\d{1,2})\. The reversed number is ([1-9]\d?) (greater|less) than the original\. What are the original tens and ones digits\?$/;

function solveAgain([prompt = "", ...boxes]: readonly string[]) {
  const combined = printedCombined.exec(prompt);
  const match = combined ?? printed.exec(prompt);
  if (!match || boxes.length !== labels.length || labels.some((label, i) => boxes[i] !== label + "□")) return null;
  const [, object, total, change, comparison] = match;
  const question = readPuzzle({ object, sum: Number(total) / (combined ? 11 : 1),
    difference: Number(change) * (comparison === "greater" ? 1 : -1), ...(combined && { combinedTotal: true }) });
  if (!question) return null;
  for (let original = 11; original <= 99; original++) {
    const tens = Math.floor(original / 10), ones = original % 10;
    if (ones && tens + ones === question.sum && 10 * ones + tens - original === question.difference) {
      return { question, answer: key([tens, ones]) };
    }
  }
  return null;
}

export const wordReversedDigits: Shape<Limits, Puzzle> = {
  id: "word.reversed-digits",
  version: 1,
  answerKind: "digit",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "puzzles must be supplied in an object" };
    const extra = Object.keys(raw).find(name => name !== "puzzles");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.puzzles) || raw.puzzles.length < 1 || raw.puzzles.length > 72) {
      return { ok: false, problem: "puzzles must list 1 to 72 digit reversals" };
    }
    const puzzles: Puzzle[] = [];
    const used = new Set<string>();
    for (const rawPuzzle of raw.puzzles) {
      const puzzle = readPuzzle(rawPuzzle);
      if (!puzzle || !digits(puzzle)) return { ok: false, problem: "puzzles must have a unique solution with two nonzero digits" };
      const id = [puzzle.sum, puzzle.difference].join("/");
      if (used.has(id)) return { ok: false, problem: "puzzles must use distinct digit sums and differences" };
      used.add(id);
      puzzles.push(puzzle);
    }
    return { ok: true, limits: { puzzles } };
  },
  ...smallSpace<Limits, Puzzle>({
    list: ({ puzzles }) => puzzles,
    item: question => ({ question: { ...question }, answer: answer(question) }),
    difficulty: ({ sum, difference }) => sum + Math.abs(difference),
    width: question => face(question).prompt.length,
  }),
  identity: ({ sum, difference }) => [sum, difference],
  answer,
  face,
  solveAgain,
  workedSteps(question) {
    const [x, y] = answer(question).parts;
    const difference = question.difference / 9;
    return [
      "Let x be the tens digit and y be the ones digit.",
      "The number is 10x + y and its reverse is 10y + x.",
      ...(question.combinedTotal ? [`Divide 11x + 11y = ${11 * question.sum} by 11.`] : []),
      `(1) x + y = ${question.sum}; (2) (10y + x) - (10x + y) = ${question.difference}`,
      `Divide (2) by 9 after collecting: y - x = ${difference}.`,
      `Add to (1): 2y = ${question.sum + difference}, so y = ${y.value}. Use (1) to get x = ${x.value}.`,
      `The tens digit is ${x.value} and the ones digit is ${y.value}.`,
    ].map(text => ({ text, marks: [] }));
  },
  steps(question) {
    const result = answer(question);
    const [x, y] = result.parts;
    return [...(question.combinedTotal ? [`11x + 11y = ${11 * question.sum}`] : []),
      `x + y = ${question.sum}`, `-9x + 9y = ${question.difference}`,
      `x = ${x.value}, y = ${y.value}`, answerLine(result)].map(text => ({ text, marks: [] }));
  },
};
