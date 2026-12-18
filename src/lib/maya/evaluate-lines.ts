import type { OperationPackage, WorkedStep } from "@/lib/question-package";
import { evaluateFrame, partAt, partPackage } from "./evaluate";
import type { LineId, LineOffer, Slots, TemplateKey } from "./lines";

export const EVALUATE_TEMPLATES = {
  "part.first": [
    "{reason} So start with {part}. What is it?", "{reason} So {part} comes first. What do you get?",
    "Let's start with {part}. {reason} What is it?", "{reason} First, work out {part}. What do you get?",
    "{reason} Can you work out {part} first?",
  ],
  "part.next": [
    "{reason} Next, {part}. What is it?", "Next is {part}. {reason} What do you get?", "{reason} So next, work out {part}.",
    "Now {part}. {reason} What is it?", "{reason} What is {part}?",
  ],
  "part.last": [
    "Now we have {part}. What is it?", "Now it's just {part}. What do you get?", "We have {part} now. Can you work it out?",
    "Next, {part}. What is it?", "Now work out {part}. What do you get?",
  ],
  "part.frame.divide": [
    "Now {equation}. Divide to find it: {part}. What is it?", "We have {equation}. The missing number is {part}. What is it?",
    "Now {equation}. What is {part}?", "Look at {equation}. To find the missing number, work out {part}.",
    "Now {equation}. Find the missing number: {part}.",
  ],
  "part.frame.subtract": [
    "Now {equation}. Subtract to find it: {part}. What is it?", "We have {equation}. The missing number is {part}. What is it?",
    "Now {equation}. What is {part}?", "Look at {equation}. To find the missing number, work out {part}.",
    "Now {equation}. Find the missing number: {part}.",
  ],
  "part.lead.first": ["First, {verb}.", "{Verb} first.", "Start: {verb}.", "First: {verb}.", "Begin: {verb}."],
  "part.lead.next": ["Next, {verb}.", "Then {verb}.", "{Verb} next.", "Next: {verb}.", "Now {verb}."],
  "part.lead.last": ["Now {verb}.", "Last, {verb}.", "{Verb} now.", "Then {verb}.", "Finally, {verb}."],
  "part.order": [
    "{reason} So {part} comes first.", "{reason} That is why {part} is first.", "{reason} So {part} goes first.",
    "{reason} We work out {part} before the rest.", "{reason} So we start with {part}.",
  ],
} as const satisfies Record<string, readonly string[]>;

type Offer = (line: LineId, key: TemplateKey, vars: Record<string, string | number>, extra: Omit<LineOffer, "line" | "texts" | "key">) => LineOffer;

const reslot = (o: LineOffer, step: string): LineOffer => ({
  ...o,
  slots: { ...o.slots, step } as Slots,
  ...(o.requires ? { requires: { ...o.requires, step } } : {}),
});

export function partHelp(pkg: OperationPackage, step: WorkedStep, stepLines: (pkg: OperationPackage, step: WorkedStep) => LineOffer[], offer: Offer): LineOffer[] | null {
  const at = partAt(pkg, step.id);
  if (!at) return null;
  if (at.inner === null) return [];
  const { part } = at;
  const own = stepLines(partPackage(pkg, part), at.inner).map((o) => reslot(o, step.id));
  if (!at.first || at.inner.kind === "try-factor") return own;
  const slots = { step: step.id };
  const frame = part.last ? evaluateFrame(pkg) : null;
  const verb = { "+": "add", "−": "subtract", "×": "multiply", "÷": "divide" }[part.step.op];
  const vars = { part: part.expr, before: part.before, reason: part.reason ?? "", equation: frame?.equation ?? "", verb, Verb: verb[0].toUpperCase() + verb.slice(1) };
  const index = Number(part.id.replace(/^e/, ""));
  const key: TemplateKey = frame ? (frame.verb === "divide" ? "part.frame.divide" : "part.frame.subtract")
    : part.last ? "part.last" : index === 1 ? "part.first" : "part.next";
  const invite = offer("step.invite", key, vars, { slots, level: 0, board: part.expr });
  const order = part.reason ? [offer("step.order", "part.order", vars, { slots, level: 1 })] : [];
  const leadKey: TemplateKey = part.last ? "part.lead.last" : index === 1 ? "part.lead.first" : "part.lead.next";
  const leads = offer("step.order", leadKey, vars, { slots }).texts;
  const led = own.filter((o) => !(o.line === "step.invite" && o.level === 0)).map((o) => ({ ...o, texts: o.texts.map((t, i) => `${leads[i % leads.length]} ${t}`) }));
  return [invite, ...led, ...order];
}

export function partEquation(pkg: OperationPackage, step: WorkedStep, equationOf: (step: WorkedStep, pkg: OperationPackage, problem: "target" | "example") => string | null): string | null | undefined {
  if (step.kind === "operate") return `${step.left} ${step.op} ${step.right} = ${step.value}`;
  const at = partAt(pkg, step.id);
  return at?.inner ? equationOf(at.inner, partPackage(pkg, at.part), "target") : undefined;
}

export function partShow(step: WorkedStep): string | null {
  if (step.kind !== "operate") return null;
  const eq = `${step.left} ${step.op} ${step.right} = ${step.value}`;
  const plusMinus = /[+−]/.test(step.rest);
  const lead = step.rule === "brackets" ? "Brackets first"
    : step.rule === "multiply-divide" ? (plusMinus ? `${step.op === "×" ? "Multiply" : "Divide"} first` : `Then ${step.op === "×" ? "multiply" : "divide"}`)
      : `Then ${step.op === "+" ? "add" : "subtract"}`;
  const now = step.rest === String(step.value) ? "" : ` Now ${step.rest}.`;
  return `${lead}: ${eq}.${now}`;
}
