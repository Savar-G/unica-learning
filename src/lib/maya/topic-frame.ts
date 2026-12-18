import type { Operation } from "@/lib/question-package";
import { dieOperation, readDieCount } from "@/lib/maya-teaching/die-count";
import { readSymmetry, symmetryOperation, SYMMETRY_LINES } from "@/lib/maya-teaching/symmetry";
import { perimeterOperation, readPerimeter } from "@/lib/maya-teaching/perimeter";

const same = (a: Operation, b: Operation) => JSON.stringify(a) === JSON.stringify(b);
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
const lines = (n: number) => `${n} ${n === 1 ? "line" : "lines"} of symmetry`;

export function topicFrame(text: string, operation: Operation): string | null {
  const die = readDieCount(text);
  if (die && same(operation, dieOperation(die.last))) {
    return `From 1 to ${die.last}, odd and even take turns. So half are ${die.kind}.`;
  }
  const shapes = readSymmetry(text);
  if (shapes && same(operation, symmetryOperation(...shapes))) {
    const [[a, x], [b, y]] = shapes.map((i) => SYMMETRY_LINES[i]);
    return `${capital(a)} has ${lines(x)}. ${capital(b)} has ${y}.`;
  }
  const claim = claimFrame(text, operation);
  if (claim) return claim;
  const clock = clockFrame(text, operation);
  if (clock) return clock;
  const rectangle = readPerimeter(text);
  if (rectangle && same(operation, perimeterOperation(rectangle.length, rectangle.width))) {
    return "Add one length and one width, then double it.";
  }
  return null;
}

export function frameOwed(text: string, operation: Operation, said: readonly string[]): string | null {
  const frame = topicFrame(text, operation);
  return frame && !said.some((t) => t.includes(frame)) ? frame : null;
}

export function topicNumbers(text: string, operation: Operation): number[] {
  const die = readDieCount(text);
  if (!die || !same(operation, dieOperation(die.last))) return [];
  return Array.from({ length: die.last }, (_, i) => i + 1).filter((x) => (x % 2 === 1) === (die.kind === "odd"));
}

const SCALE = /^A scale's marks are (\d+), (\d+), (\d+)\. True or false: (\d+) intervals above \2 is (\d+)\.$/;
const MINUTE = /^True or false: the minute hand (\d) marks past the (\d{1,2}) shows (\d+) minutes\.$/;
const MARBLES = /^True or false: with (\d+) red, (\d+) blue and (\d+) green marbles, red is more likely than the other colours together\.$/;
const AREA = /^True or false: (\d+) by (\d+) squares is bigger than (\d+) by (\d+) squares\.$/;
const MONEY = /^True or false: (\d+) \$20 bills and (\d+) quarters is \$\d+\.\d\d\.$/;
const dollars = (n: number) => "$" + (Number.isInteger(n) ? String(n) : n.toFixed(2));

function claimFrame(text: string, operation: Operation): string | null {
  const t = text.trim();
  const scale = SCALE.exec(t);
  if (scale) {
    const [a, b, c, m] = [+scale[1], +scale[2], +scale[3], +scale[4]];
    const k = b - a;
    if (k > 0 && c - b === k && same(operation, { kind: "evaluate", operands: [`${b} + ${m} × ${k}`] })) return `The marks go up by ${k} each time. So each interval is ${k}.`;
  }
  const minute = MINUTE.exec(t);
  if (minute && same(operation, { kind: "evaluate", operands: [`${minute[2]} × 5 + ${minute[1]}`] })) {
    return "Each number on the clock is 5 minutes. Each small mark is 1 more minute.";
  }
  const marbles = MARBLES.exec(t);
  if (marbles && same(operation, { kind: "add", operands: [+marbles[2], +marbles[3]] })) {
    return "Red is more likely only if there are more red marbles than blue and green together.";
  }
  const area = AREA.exec(t);
  if (area && same(operation, { kind: "multiply", operands: [+area[1], +area[2]] })) {
    return `${area[3]} by ${area[4]} squares is ${+area[3] * +area[4]} squares. Bigger means more squares.`;
  }
  const cash = MONEY.exec(t);
  if (cash) {
    const [bills, quarters] = [+cash[1], +cash[2]];
    if (same(operation, { kind: "decimal-add", operands: [bills * 20, (quarters * 25) / 100] })) {
      return `${bills} $20 bills make ${dollars(bills * 20)}. ${quarters} quarters make ${dollars((quarters * 25) / 100)}.`;
    }
  }
  return null;
}

export const topicQuestion = (text: string, operation: Operation): boolean => topicFrame(text, operation) !== null || operation.kind === "time-add";

const CLOCK = /^What time is (\d+) minutes after (1[0-2]|[1-9]):([0-5]\d)\?$/;

function clockFrame(text: string, operation: Operation): string | null {
  const m = CLOCK.exec(text.trim());
  if (!m || operation.kind !== "time-add") return null;
  const [minutes, hours, mm] = [+m[1], +m[2], +m[3]];
  const [from, d] = operation.operands;
  if (from.hours !== hours || from.minutes !== mm || d.type !== "quantity" || d.unit !== "min" || d.value !== minutes) return null;
  if (mm !== 0 && mm + minutes > 60) return `First count on to the next hour, ${hours + 1}:00. Then count the minutes left.`;
  return mm + minutes < 60 ? `The hour stays ${hours}. Count on the minutes.` : null;
}

export function topicRelations(operation: Operation, text = ""): { op: "add" | "subtract" | "multiply"; operands: number[] }[] {
  const area = AREA.exec(text.trim());
  if (area && same(operation, { kind: "multiply", operands: [+area[1], +area[2]] })) return [{ op: "multiply", operands: [+area[3], +area[4]] }];
  if (operation.kind !== "time-add") return [];
  const [from, d] = operation.operands;
  if (d.type !== "quantity" || d.unit !== "min") return [];
  const toHour = 60 - from.minutes;
  if (from.minutes !== 0 && from.minutes + d.value > 60) {
    return [
      { op: "add", operands: [from.minutes, toHour] }, { op: "subtract", operands: [60, from.minutes] },
      { op: "subtract", operands: [d.value, toHour] }, { op: "add", operands: [toHour, d.value - toHour] },
    ];
  }
  return [{ op: "add", operands: [from.minutes, d.value] }];
}
