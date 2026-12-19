import { answerLine, mathToken, wordToken, type Answer, type StoryFace } from "../contract";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Puzzle = { change: number; total: number; presentation?: "comparison" | "adjust-first" } & (
  { operation?: undefined; by?: undefined } | { operation: "multiply" | "divide"; by: number }
);
interface Limits { puzzles: Puzzle[] }

const KEY = "x";
const bound = (n: unknown, low: number, high: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= low && n <= high;

function inverse({ change, total, operation, by = 1, presentation }: Puzzle): number {
  if (presentation === "adjust-first") return total * by - change;
  const adjusted = total - change;
  return operation === "divide" ? adjusted * by : adjusted / by;
}

function readPuzzle(raw: unknown): Puzzle | null {
  if (!isRecord(raw)) return null;
  const { change, total, operation, by, presentation } = raw;
  if (!bound(change, -30, 30) || !bound(total, 1, 99)) return null;
  if (operation === undefined && Object.keys(raw).length === 2) return change === 0 ? null : { change, total };
  if ((operation !== "multiply" && operation !== "divide") || !bound(by, 2, 9) ||
      Object.keys(raw).length !== (presentation === undefined ? 4 : 5)) return null;
  if (presentation !== undefined && (operation !== "divide" || change === 0 ||
      presentation !== "comparison" && presentation !== "adjust-first")) return null;
  return { change, total, operation, by, ...(presentation && { presentation }) };
}

const key = (value: number): Answer => ({ parts: [{ name: KEY, kind: "fraction", value: String(value) }] });
const answer = (puzzle: Puzzle) => key(inverse(puzzle));

function face({ change, total, operation, by, presentation }: Puzzle): StoryFace {
  const start = operation ? `I ${operation} x by ${by}.` : "I start with a number x.";
  const adjustment = change ? ` Then I ${change > 0 ? "add" : "subtract"} ${Math.abs(change)}.` : "";
  const prompt = presentation === "comparison" ?
    `1/${by} of x is ${Math.abs(change)} ${change > 0 ? "less" : "more"} than ${total}. What is x?` :
    presentation === "adjust-first" ?
      `I ${change > 0 ? "add" : "subtract"} ${Math.abs(change)} ${change > 0 ? "to" : "from"} x, then divide by ${by}. The result is ${total}. What is x?`
      : `${start}${adjustment} The result is ${total}. What is x?`;
  return { kind: "story", tokens: prompt.split(" ").map(word => /^(?:x|\d+(?:\/\d+)?)$/.test(word) ? mathToken(word) : wordToken(word)), blank: KEY };
}

function solveAgain([prompt, ...rest]: readonly string[]) {
  if (rest.length) return null;
  const compared = /^1[/⁄]([2-9]) of x is ([1-9]\d?) (less|more) than ([1-9]\d?)\. What is x\?□$/.exec(prompt ?? "");
  const changed = /^I (add|subtract) ([1-9]\d?) (to|from) x, then divide by ([2-9])\. The result is ([1-9]\d?)\. What is x\?□$/.exec(prompt ?? "");
  if (compared || changed) {
    if (changed && ((changed[1] === "add") !== (changed[3] === "to"))) return null;
    const question = compared ? readPuzzle({ change: Number(compared[2]) * (compared[3] === "less" ? 1 : -1),
      total: Number(compared[4]), by: Number(compared[1]), operation: "divide", presentation: "comparison" })
      : readPuzzle({ change: Number(changed![2]) * (changed![1] === "add" ? 1 : -1), total: Number(changed![5]),
        by: Number(changed![4]), operation: "divide", presentation: "adjust-first" });
    if (!question || question.operation !== "divide") return null;
    const { by, change, total } = question;
    for (let x = 1; x <= 99; x++) {
      const result = compared ? x / by + change : (x + change) / by;
      if (result === total) return { question, answer: key(x) };
    }
    return null;
  }
  const match = /^I (?:start with a number x|(multiply|divide) x by ([2-9]))\.(?: Then I (add|subtract) ([1-9]\d?)\.)? The result is ([1-9]\d?)\. What is x\?□$/.exec(prompt ?? "");
  if (!match) return null;
  const [, operation, byText, direction, amount, totalText] = match;
  const change = amount === undefined ? 0 : Number(amount) * (direction === "add" ? 1 : -1);
  const total = Number(totalText);
  const by = Number(byText ?? 1);
  if (Math.abs(change) > 30 || (!operation && change === 0)) return null;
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
      const id = JSON.stringify(puzzleIdentity(puzzle));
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
  identity: puzzleIdentity,
  answer,
  face,
  solveAgain,
  steps(puzzle) {
    const { change, total, operation, by, presentation } = puzzle;
    const amount = Math.abs(change);
    const symbol = change > 0 ? "+" : "-";
    const adjusted = total - change;
    const left = operation === "divide" ? `x ÷ ${by}` : operation === "multiply" ? `${by}x` : "x";
    const result = answerLine(answer(puzzle));
    if (presentation === "adjust-first") {
      return [`(x ${symbol} ${amount}) ÷ ${by} = ${total}`, `x ${symbol} ${amount} = ${total * by!}`,
        result].map(text => ({ text, marks: [] }));
    }
    const work = change ? [`${left} ${symbol} ${amount} = ${total}`, `${total} ${change > 0 ? "-" : "+"} ${amount} = ${adjusted}`]
      : [`${left} = ${total}`];
    if (operation) work.push(`${adjusted} ${operation === "divide" ? "×" : "÷"} ${by} = ${result}`);
    return [...work, result].map(text => ({ text, marks: [] }));
  },
};

function puzzleIdentity({ presentation, ...puzzle }: Puzzle) {
  return presentation === "adjust-first" ? { ...puzzle, presentation } : puzzle;
}
