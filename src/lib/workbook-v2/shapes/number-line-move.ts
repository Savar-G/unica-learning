import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const directions = ["left", "right"] as const;
type Direction = (typeof directions)[number];
interface Question { start: number; distance: number; direction: Direction }
interface Limits { start: Range; distance: Range; direction: Direction | "any" }
const bounds = { start: { min: -16, max: 16 }, distance: { min: 1, max: 16 } };

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value }] });
const end = ({ start, distance, direction }: Question) => start + (direction === "left" ? -distance : distance);
const answer = (q: Question) => key(String(end(q)));
const prompt = ({ start, distance, direction }: Question) => `Start at ${start}, move ${direction === "left" ? "-" : "+"}${distance}`;

function list({ start, distance, direction }: Limits): Question[] {
  const questions: Question[] = [];
  for (let point = start.min; point <= start.max; point++) {
    for (let move = distance.min; move <= distance.max; move++) {
      for (const toward of directions) {
        if (direction === "any" || direction === toward) questions.push({ start: point, distance: move, direction: toward });
      }
    }
  }
  return questions;
}

export const numberLineMove: Shape<Limits, Question> = {
  id: "int.number-line-move",
  version: 1,
  answerKind: "signed-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, bounds, { direction: [...directions, "any"] }), limits => list(limits).length),
  ...smallSpace({
    list,
    item: question => ({ question, answer: answer(question) }),
    difficulty: q => (q.start * end(q) < 0 ? 100 : 0) + Math.abs(q.start) + q.distance,
    width: q => prompt(q).length * 10 + String(end(q)).length,
  }),
  answer,
  face: q => expressionFace(prompt(q)),
  solveAgain(rows) {
    const printed = /^Start at (0|-?[1-9]\d?), move ([+-])([1-9]\d?)$/.exec(expressionOf(rows) ?? "");
    if (!printed) return null;
    const [, place, sign, length] = printed;
    const start = Number(place), distance = Number(length), direction = sign === "-" ? "left" : "right";
    if (!within(start, bounds.start) || !within(distance, bounds.distance)) return null;
    const movement = direction === "left" ? `-${length}` : length;
    const result = valueOf(`(${place}) + (${movement})`);
    return result?.bottom === BigInt(1) ? { question: { start, distance, direction }, answer: key(String(result.top)) } : null;
  },
  steps({ start, distance, direction }) {
    const operator = direction === "left" ? "-" : "+";
    const value = String(end({ start, distance, direction }));
    const point = start < 0 ? `(${start})` : String(start);
    return [`${point} ${operator} ${distance} = ${value}`, value].map(text => ({ text, marks: [] }));
  },
};
