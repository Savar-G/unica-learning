import type { AnswerValue, Operation, OperationPackage, WorkedStep } from "@/lib/question-package";
import type { LineId, LineOffer, TemplateKey } from "./lines";

export const CLOCK_TEMPLATES = {
  "point.count.hour": [
    "Start at {from}. First count on to {to}, the next hour.", "Begin at {from}. Count on to the next hour, {to}.",
    "From {from}, go to the next hour first: {to}.", "Start at {from}. The next hour is {to}. Count on to it.",
    "Begin at {from}. First get to {to}.",
  ],
  "operation.count.hour": [
    "How many minutes from {from} to {to}?", "From {from} to {to} is how many minutes?", "Count the minutes from {from} to {to}.",
    "How many minutes does it take to get from {from} to {to}?", "What is the number of minutes from {from} to {to}?",
  ],
  "show.count.hour": [
    "From {from} to {to} is {minutes} minutes.", "It is {minutes} minutes from {from} to {to}.", "{from} to {to} is {minutes} minutes.",
    "Counting on from {from} to {to} takes {minutes} minutes.", "There are {minutes} minutes from {from} to {to}.",
  ],
  "point.count.rest": [
    "We used {used} of the {total} minutes. So {left} minutes are left.", "That took {used} minutes. {total} − {used} = {left} minutes left.",
    "{used} minutes are used. {left} of the {total} minutes are still left.", "We have {left} more minutes to count, after {from}.",
    "Take away the {used} minutes we used. {left} minutes are left.",
  ],
  "operation.count.rest": [
    "What time is {left} minutes after {from}?", "Count on {left} more minutes from {from}. What time is it?",
    "From {from}, count on {left} minutes. Where do you land?", "What is {left} minutes after {from}?",
    "Add {left} minutes to {from}. What time do you get?",
  ],
  "point.count.one": [
    "Start at {from}. The minutes go up by {minutes}.", "Begin at {from}. Add {minutes} to the minutes.",
    "From {from}, count on {minutes} minutes. The hour stays the same.", "Start at {from}. Count on {minutes} minutes.",
    "The hour stays {hour}. Count on {minutes} minutes from {from}.",
  ],
  "operation.count.one": [
    "The minutes start at {start}. Add {minutes}. What time is it?", "Work out {start} + {minutes}. What time does the clock show?",
    "{start} + {minutes} minutes past {hour}. What time is that?", "Add {minutes} to the {start} minutes. What time do you get?",
    "Count on {minutes} minutes from {from}. What time is it?",
  ],
} as const satisfies Record<string, readonly string[]>;

type Offer = (line: LineId, key: TemplateKey, vars: Record<string, string | number>, extra: Omit<LineOffer, "line" | "texts" | "key">) => LineOffer;
type CountOn = Extract<WorkedStep, { kind: "count-on" }>;

export function clockSaid(v: AnswerValue): string | null {
  return v.type === "time" && v.period === null && v.hours >= 1 && v.hours <= 12 ? `${v.hours}:${String(v.minutes).padStart(2, "0")}` : null;
}

export function clockExpr(op: Operation): string | null {
  if (op.kind !== "time-add") return null;
  const [t, d] = op.operands;
  const at = clockSaid(t);
  return at && d.type === "quantity" && d.unit === "min" ? `${d.value} minutes after ${at}` : null;
}

export const clockWhere = (step: CountOn) => (step.id === "to-hour" ? "the next hour" : "the minutes");

export function clockShow(step: WorkedStep, op: Operation): string | null {
  if (step.kind === "result") {
    const [expr, value] = [clockExpr(op), clockSaid(step.value)];
    return expr && value ? `${expr} is ${value}` : null;
  }
  if (step.kind !== "count-on") return null;
  const [from, to] = [clockSaid(step.from), clockSaid(step.to)];
  return from && to ? `${step.minutes} minutes after ${from} is ${to}.` : null;
}

export function clockHelp(pkg: OperationPackage, step: WorkedStep, offer: Offer): LineOffer[] | null {
  if (step.kind !== "count-on" || pkg.operation.kind !== "time-add") return null;
  const [from, to] = [clockSaid(step.from), clockSaid(step.to)];
  const d = pkg.operation.operands[1];
  if (!from || !to || d.type !== "quantity") return null;
  const slots = { step: step.id };
  const at = (line: LineId, key: TemplateKey, vars: Record<string, string | number>, level: 1 | 2 | 3) => offer(line, key, vars, { slots, level });
  if (step.id === "to-hour") {
    const vars = { from, to, minutes: step.minutes };
    return [at("step.point", "point.count.hour", vars, 1), at("step.operation", "operation.count.hour", vars, 2), at("step.show", "show.count.hour", vars, 3)];
  }
  const before = pkg.steps.find((s): s is CountOn => s.kind === "count-on" && s.id === "to-hour");
  if (before) {
    const vars = { from, used: before.minutes, total: d.value, left: step.minutes };
    return [at("step.point", "point.count.rest", vars, 1), at("step.operation", "operation.count.rest", vars, 2)];
  }
  const vars = { from, minutes: step.minutes, hour: `${step.from.hours} o'clock`, start: step.from.minutes };
  return [at("step.point", "point.count.one", vars, 1), at("step.operation", "operation.count.one", vars, 2)];
}

export const clockAnswers = (step: WorkedStep): AnswerValue[] =>
  step.kind !== "count-on" ? [] : step.id === "to-hour" ? [{ type: "number", value: step.minutes }] : [step.to];

export const clockValues = (step: WorkedStep): AnswerValue[] =>
  step.kind === "count-on" ? [{ type: "number", value: 60 }, step.from, step.to] : [];
