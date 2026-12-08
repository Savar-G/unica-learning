import { mathToken, wordToken, type Answer, type StoryFace } from "../contract";
import { collectedFromPrint } from "./collect-expression-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Changes = [number] | [number, number];
interface Question { changes: Changes }
interface Limits { changes: Changes[] }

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

function face({ changes: [first, second] }: Question): StoryFace {
  const firstLine = comparison("blue", "red", first);
  const rest = second === undefined ? "" : " " + comparison("green", "blue", second);
  const target = second === undefined ? "blue" : "green";
  const prose = `The red box holds x cards. ${firstLine}${rest} Write the number of cards in the ${target} box as an expression in x.`;
  return { kind: "story", tokens: prose.split(" ").map(word => /^(?:x|\d+)$/.test(word) ? mathToken(word) : wordToken(word)), blank: "answer" };
}

// Read the comparisons and the requested box from the text on the page.
const printed = /^The red box holds x cards\. The blue box holds ([1-9]\d?) (more|fewer) cards than the red box\.(?: The green box holds ([1-9]\d?) (more|fewer) cards than the blue box\.)? Write the number of cards in the (blue|green) box as an expression in x\.□$/;

function solveAgain(rows: readonly string[]) {
  const match = rows.length === 1 ? printed.exec(rows[0]) : null;
  if (!match) return null;
  const [, a, comparisonA, b, comparisonB, target] = match;
  if (Boolean(b) !== (target === "green")) return null;
  const first = comparisonA === "more" ? Number(a) : -Number(a);
  const second = comparisonB === "more" ? Number(b) : -Number(b);
  const changes = readChanges(b === undefined ? [first] : [first, second]);
  if (!changes) return null;
  const arithmetic = `x ${comparisonA === "more" ? "+" : "-"} ${a}` + (b === undefined ? "" : ` ${comparisonB === "more" ? "+" : "-"} ${b}`);
  const value = collectedFromPrint(arithmetic);
  return value === null ? null : { question: { changes }, answer: key(value) };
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
    const changes: Changes[] = [];
    const seen = new Set<string>();
    for (const entry of raw.changes) {
      const read = readChanges(entry);
      if (!read || seen.has(read.join(","))) return { ok: false, problem: "use distinct changes of magnitude 2 to 20, with opposite signs in a chain" };
      changes.push(read);
      seen.add(read.join(","));
    }
    return { ok: true, limits: { changes } };
  },
  ...smallSpace<Limits, Question>({
    list: ({ changes }) => changes.map(change => ({ changes: change })),
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ changes }) => changes.length,
    width: question => answer(question).parts[0].value.length,
  }),
  answer,
  face,
  solveAgain,
  steps(question) {
    const expression = "x" + question.changes.map(delta => delta < 0 ? ` - ${-delta}` : ` + ${delta}`).join("");
    const value = answer(question).parts[0].value;
    return [{ text: `${expression} = ${value}`, marks: [] }, { text: value, marks: [] }];
  },
};
