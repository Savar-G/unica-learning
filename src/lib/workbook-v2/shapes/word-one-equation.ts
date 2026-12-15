import { answerLine, mathToken, wordToken, type Answer, type StoryFace } from "../contract";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Puzzle = { change: number; total: number } & (
  { operation?: undefined; by?: undefined } | { operation: "multiply" | "divide"; by: number }
);
interface Limits { puzzles: Puzzle[] }

const KEY = "x";
const bound = (n: unknown, low: number, high: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= low && n <= high;

function inverse({ change, total, operation, by = 1 }: Puzzle): number {
  const adjusted = total - change;
  return operation === "divide" ? adjusted * by : adjusted / by;
}

function readPuzzle(raw: unknown): Puzzle | null {
  if (!isRecord(raw)) return null;
  const { change, total, operation, by } = raw;
  if (!bound(change, -30, 30) || change === 0 || !bound(total, 1, 99)) return null;
  if (operation === undefined && Object.keys(raw).length === 2) return { change, total };
  if ((operation !== "multiply" && operation !== "divide") || !bound(by, 2, 9) || Object.keys(raw).length !== 4) return null;
  return { change, total, operation, by };
}

const key = (value: number): Answer => ({ parts: [{ name: KEY, kind: "fraction", value: String(value) }] });
const answer = (puzzle: Puzzle) => key(inverse(puzzle));

function face({ change, total, operation, by }: Puzzle): StoryFace {
  const start = operation ? `I ${operation} x by ${by}.` : "I start with a number x.";
  const prompt = `${start} Then I ${change > 0 ? "add" : "subtract"} ${Math.abs(change)}. The result is ${total}. What is x?`;
  return { kind: "story", tokens: prompt.split(" ").map(word => /^(?:x|\d+)$/.test(word) ? mathToken(word) : wordToken(word)), blank: KEY };
}

/** Recover the operations from the printed words and check for a whole number that gives the stated result. */
function solveAgain([prompt, ...rest]: readonly string[]) {
  if (rest.length) return null;
  const match = /^I (?:start with a number x|(multiply|divide) x by ([2-9]))\. Then I (add|subtract) ([1-9]\d?)\. The result is ([1-9]\d?)\. What is x\?□$/.exec(prompt ?? "");
  if (!match) return null;
  const [, operation, byText, direction, amount, totalText] = match;
  const change = Number(amount) * (direction === "add" ? 1 : -1);
  const total = Number(totalText);
  const by = Number(byText ?? 1);
  if (Math.abs(change) > 30) return null;
  const question: Puzzle = operation === "multiply" || operation === "divide"
    ? { change, total, operation, by } : { change, total };
  for (let x = 1; x <= 99; x++) {
    const first = operation === "divide" ? x / by : x * by;
    if (first + change === total) return { question, answer: key(x) };
  }
  return null;
}

export const wordOneEquation: Shape<Limits, Puzzle> = {
  id: "word.one-equation",
  version: 3,
  answerKind: "fraction",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "puzzles must be supplied in an object" };
    const extra = Object.keys(raw).find(name => name !== "puzzles");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.puzzles) || raw.puzzles.length < 1 || raw.puzzles.length > 100) {
      return { ok: false, problem: "puzzles must list 1 to 100 number puzzles" };
    }
    const puzzles: Puzzle[] = [];
    const seen = new Set<string>();
    for (const entry of raw.puzzles) {
      const puzzle = readPuzzle(entry);
      if (!puzzle || !bound(inverse(puzzle), 1, 99)) return { ok: false, problem: "puzzles must each have one whole-number solution from 1 to 99" };
      const id = JSON.stringify(puzzle);
      if (seen.has(id)) return { ok: false, problem: "puzzles must be distinct" };
      seen.add(id);
      puzzles.push(puzzle);
    }
    return { ok: true, limits: { puzzles } };
  },
  ...smallSpace<Limits, Puzzle>({
    list: ({ puzzles }) => puzzles,
    item: question => ({ question: { ...question }, answer: answer(question) }),
    difficulty: ({ operation }) => Number(Boolean(operation)),
    width: question => String(inverse(question)).length,
  }),
  answer,
  face,
  solveAgain,
  steps(puzzle) {
    const { change, total, operation, by } = puzzle;
    const amount = Math.abs(change);
    const symbol = change > 0 ? "+" : "-";
    const adjusted = total - change;
    const left = operation === "divide" ? `x ÷ ${by}` : operation === "multiply" ? `${by}x` : "x";
    const result = answerLine(answer(puzzle));
    const work = [`${left} ${symbol} ${amount} = ${total}`, `${total} ${change > 0 ? "-" : "+"} ${amount} = ${adjusted}`];
    if (operation) work.push(`${adjusted} ${operation === "divide" ? "×" : "÷"} ${by} = ${result}`);
    return [...work, result].map(text => ({ text, marks: [] }));
  },
};
