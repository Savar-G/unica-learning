import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
const key = (value: number): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value: String(value) }] });
const rows = (start: number, change: number) => line(`Start at ${start}, move ${change > 0 ? "+" : ""}${change}`);
const steps = (start: number, change: number, end: number) =>
  [`${start < 0 ? `(${start})` : start} ${change < 0 ? "-" : "+"} ${Math.abs(change)} = ${end}`, String(end)].map(said);
const all = { start: { min: -16, max: 16 }, distance: { min: 1, max: 16 }, direction: "any" };
const across = rows(-4, 8), sameSide = rows(-4, 2), left = rows(3, -5);
export const numberLineMoveFacts: ShapeRegistration = {
  id: "int.number-line-move",
  working: "signed-expressions",
  limits: { start: rangeLimit(-16, 16), distance: rangeLimit(1, 16), direction: choiceLimit(["left", "right"], "any") },
  read(printed) {
    const text = expressionIn(printed) ?? "";
    const parts = /^Start at (0|-?[1-9]\d?), move ([+-][1-9]\d?)$/.exec(text);
    if (!parts) return null;
    const start = Number(parts[1]), change = Number(parts[2]);
    const distance = Math.abs(change);
    if (Math.abs(start) > 16 || distance > 16) return null;
    const end = start + change;
    return {
      answer: key(end),
      features: { start, distance, direction: change > 0 ? "right" : "left" },
      widths: { characters: text.length * 10 + String(end).length },
      steps: steps(start, change, end),
    };
  },
  space: range(-16, 16).flatMap(start => range(1, 16).flatMap(distance => [rows(start, -distance), rows(start, distance)])),
  cases: [{ name: "all starts and directions", limits: all }],
  smallSpaces: [{
    name: "one and two right of minus four",
    limits: { start: { min: -4, max: -4 }, distance: { min: 1, max: 2 }, direction: "right" },
    questions: [rows(-4, 1), sameSide],
  }],
  witnesses: [
    { limit: "start", limits: { ...all, start: { min: -4, max: 0 } }, inside: across, outside: left },
    { limit: "distance", limits: { ...all, distance: { min: 1, max: 2 } }, inside: sameSide, outside: across },
    { limit: "direction", limits: { ...all, direction: "right" }, inside: across, outside: left },
  ],
  harder: [{ name: "cross zero", easier: sameSide, harder: across }],
  examples: [
    { name: "move from a negative start to a positive end", rows: across, answer: key(4), steps: steps(-4, 8, 4) },
    { name: "move to a negative end", rows: left, answer: key(-2), steps: steps(3, -5, -2) },
  ],
  refusedLimits: [{ name: "a move must have positive distance", raw: { ...all, distance: { min: 0, max: 2 } }, problem: "distance must be from 1 to 16" }],
  refusedRows: [
    { name: "the move needs a sign", rows: line("Start at 1, move 4") },
    { name: "the move must change position", rows: line("Start at 1, move +0") },
  ],
};
