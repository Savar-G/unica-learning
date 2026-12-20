import { mathToken, wordToken, type Answer, type StoryFace } from "../contract";
import { collectedFromPrint } from "./collect-expression-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Changes = [number] | [number, number];
interface Question { changes: Changes; presentation?: "reverse-first" }
interface Limits { changes: (Changes | Question)[] }

const magnitudeFits = (delta: number) => Number.isInteger(delta) && Math.abs(delta) >= 2 && Math.abs(delta) <= 20;
function readChanges(raw: unknown): Changes | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 2) return null;
  const [first, second] = raw;
  if (typeof first !== "number" || !magnitudeFits(first)) return null;
  if (raw.length === 1) return [first];
  return typeof second === "number" && magnitudeFits(second) && first * second < 0 ? [first, second] : null;
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const signed = (value: number) => value < 0 ? String(value) : value > 0 ? `+${value}` : "";
const answer = ({ changes }: Question) => key("x" + signed(changes.reduce((a, b) => a + b, 0)));

function comparison(place: string, previous: string, delta: number): string {
  return `The ${place} box holds ${Math.abs(delta)} ${delta > 0 ? "more" : "fewer"} cards than the ${previous} box.`;
}

function face({ changes: [first, second], presentation }: Question): StoryFace {
  const firstLine = presentation === "reverse-first"
    ? `It has ${Math.abs(first)} ${first > 0 ? "fewer" : "more"} cards than the blue box.`
    : comparison("blue", "red", first);
  const rest = second === undefined ? "" : " " + comparison("green", "blue", second);
  const target = second === undefined ? "blue" : "green";
  const prose = `The red box holds x cards. ${firstLine}${rest} Write the number of cards in the ${target} box as an expression in x.`;
  return { kind: "story", tokens: prose.split(" ").map(word => /^(?:x|\d+)$/.test(word) ? mathToken(word) : wordToken(word)), blank: "answer" };
}

const printed = /^The red box holds x cards\. The blue box holds ([1-9]\d?) (more|fewer) cards than the red box\.(?: The green box holds ([1-9]\d?) (more|fewer) cards than the blue box\.)? Write the number of cards in the (blue|green) box as an expression in x\.□$/;
const printedReverse = /^The red box holds x cards\. It has ([1-9]\d?) (more|fewer) cards than the blue box\.(?: The green box holds ([1-9]\d?) (more|fewer) cards than the blue box\.)? Write the number of cards in the (blue|green) box as an expression in x\.□$/;

function solveAgain(rows: readonly string[]) {
  if (rows.length !== 1) return null;
  const reversed = printedReverse.exec(rows[0]);
  const match = reversed ?? printed.exec(rows[0]);
  if (!match) return null;
  const [, a, comparisonA, b, comparisonB, target] = match;
  if (Boolean(b) !== (target === "green")) return null;
  const first = Number(a) * (comparisonA === "more" ? 1 : -1) * (reversed ? -1 : 1);
  const second = comparisonB === "more" ? Number(b) : -Number(b);
  const changes = readChanges(b === undefined ? [first] : [first, second]);
  if (!changes) return null;
  const arithmetic = `x ${first > 0 ? "+" : "-"} ${a}` + (b === undefined ? "" : ` ${comparisonB === "more" ? "+" : "-"} ${b}`);
  const value = collectedFromPrint(arithmetic);
  return value === null ? null : { question: { changes, ...(reversed && { presentation: "reverse-first" as const }) }, answer: key(value) };
}

export const wordExpression: Shape<Limits, Question> = {
  id: "word.expression",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "changes");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.changes) || raw.changes.length < 1 || raw.changes.length > 100) {
      return { ok: false, problem: "changes must list 1 to 100 different comparisons" };
    }
    const changes: Limits["changes"] = [];
    const seen = new Set<string>();
    for (const entry of raw.changes) {
      const reversed = isRecord(entry) && entry.presentation === "reverse-first" && Object.keys(entry).length === 2;
      const read = readChanges(reversed ? entry.changes : entry);
      if (!read || seen.has(read.join(","))) return { ok: false, problem: "use distinct changes of magnitude 2 to 20, with opposite signs in a chain" };
      changes.push(reversed ? { changes: read, presentation: "reverse-first" } : read);
      seen.add(read.join(","));
    }
    return { ok: true, limits: { changes } };
  },
  ...smallSpace<Limits, Question>({
    list: ({ changes }) => changes.map(change => Array.isArray(change) ? ({ changes: change }) : change),
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ changes }) => changes.length,
    width: question => answer(question).parts[0].value.length,
  }),
  identity: ({ changes }) => ({ changes }),
  answer,
  face,
  solveAgain,
  workedSteps(question) {
    const [a, b] = question.changes;
    const value = answer(question).parts[0].value;
    const adjustment = (amount: number) => amount < 0 ? ` − ${-amount}` : ` + ${amount}`;
    const blue = `x${adjustment(a)}`;
    const work = [`The blue box holds ${blue} cards.`];
    if (b !== undefined) work.push(`Apply the second change: (${blue})${adjustment(b)}.`);
    return [...work, `The ${b === undefined ? "blue" : "green"} box holds ${value} cards.`].map(text => ({ text, marks: [] }));
  },
  steps(question) {
    const expression = "x" + question.changes.map(delta => delta < 0 ? ` - ${-delta}` : ` + ${delta}`).join("");
    const value = answer(question).parts[0].value;
    return [{ text: `${expression} = ${value}`, marks: [] }, { text: value, marks: [] }];
  },
};
