import { mathToken, wordToken, type Answer, type StoryFace } from "../contract";
import { collectedFromPrint } from "./collect-expression-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Rectangle { object: string; length: string; width: string }
interface Limits { rectangles: Rectangle[] }

const name = /^[a-z]+(?: [a-z]+){0,2}$/;
const edge = /^([2-9]?)([xy])\+([1-9])$/;

function readRectangle(raw: unknown): Rectangle | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 3) return null;
  const { object, length, width } = raw;
  return typeof object === "string" && object.length <= 24 && name.test(object) &&
    typeof length === "string" && edge.test(length) && typeof width === "string" && edge.test(width)
    ? { object, length, width } : null;
}

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const term = (coefficient: number, letter: string) => coefficient ? `${coefficient}${letter}` : "";

function answer({ length, width }: Rectangle): Answer {
  const coefficients = { x: 0, y: 0 };
  let constant = 0;
  for (const side of [length, width]) {
    const [, magnitude, letter, extra] = edge.exec(side)!;
    if (letter === "x" || letter === "y") coefficients[letter] += 2 * Number(magnitude || 1);
    constant += 2 * Number(extra);
  }
  return key([term(coefficients.x, "x"), term(coefficients.y, "y"), String(constant)].filter(Boolean).join("+"));
}

const edgesOf = ({ length, width }: Rectangle) => [length, width, length, width].map(edge => `(${edge})`).join(" + ");
const identity = ({ length, width }: Rectangle) => [length, width].sort();

function face({ object, length, width }: Rectangle): StoryFace {
  const prompt = `A rectangular ${object} is ${length} cm long and ${width} cm wide. Simplify its perimeter in centimetres.`;
  const tokens = prompt.split(" ").map(word => edge.test(word) ? mathToken(word) : wordToken(word));
  return { kind: "story", tokens, blank: "answer" };
}

function solveAgain([printed = "", ...rest]: readonly string[]) {
  if (rest.length) return null;
  const match = /^A rectangular ([a-z ]+) is ([2-9]?[xy]\+[1-9]) cm long and ([2-9]?[xy]\+[1-9]) cm wide\. Simplify its perimeter in centimetres\.□$/.exec(printed);
  if (!match) return null;
  const [, object, length, width] = match;
  const question = readRectangle({ object, length, width });
  const value = question && collectedFromPrint(edgesOf(question));
  return value && question ? { question, answer: key(value) } : null;
}

export const wordPerimeter: Shape<Limits, Rectangle> = {
  id: "word.perimeter",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const unknown = Object.keys(raw).find(field => field !== "rectangles");
    if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    if (!Array.isArray(raw.rectangles) || raw.rectangles.length < 1 || raw.rectangles.length > 100) {
      return { ok: false, problem: "rectangles must list 1 to 100 perimeter problems" };
    }
    const rectangles: Rectangle[] = [];
    const seen = new Set<string>();
    for (const entry of raw.rectangles) {
      const rectangle = readRectangle(entry);
      const id = rectangle && identity(rectangle).join(":");
      if (!rectangle || !id || seen.has(id)) return { ok: false, problem: "rectangles need distinct pairs of positive linear dimensions" };
      seen.add(id);
      rectangles.push(rectangle);
    }
    return { ok: true, limits: { rectangles } };
  },
  ...smallSpace<Limits, Rectangle>({
    list: ({ rectangles }) => rectangles,
    item: question => ({ question: { ...question }, answer: answer(question) }),
    width: question => answer(question).parts[0].value.length,
    difficulty: ({ length, width }) => Number(length.includes("x") !== width.includes("x")),
  }),
  identity,
  face,
  answer,
  solveAgain,
  steps(question) {
    const perimeter = answer(question).parts[0].value;
    return [{ text: `${edgesOf(question)} = ${perimeter}`, marks: [] }, { text: perimeter, marks: [] }];
  },
};
