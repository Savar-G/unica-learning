import {
  checkQuestionPackage, workedSteps,
  type MissingNumberStep, type Operation, type OperationLimits, type PackageCheck, type QuestionPackage, type WorkedStep,
} from "@/lib/question-package";
import { inverseText, printedEquation, reducedText, zerosText } from "./missing-number-text";
import { completeExpression, wholeTurn } from "./numbers";
import { trialStep, type TrialStep } from "./trial-factor";

export type FrameStep = Extract<MissingNumberStep, { kind: "missing-frame" }>;
export type ZerosStep = Extract<MissingNumberStep, { kind: "drop-zeros" }>;
export type Printed = Pick<FrameStep, "sign" | "known" | "unknownFirst" | "total">;
export type MissingMethod = "divide" | "zeros" | "try" | "subtract";

export const MISSING_MAX = 999_999;
const LONG_DIVISOR_MAX = 99;

export interface MissingWork {
  method: MissingMethod;
  answer: number;
  operation: Operation;
  steps: WorkedStep[];
}

const isWhole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= MISSING_MAX;
const trailingZeros = (n: number) => { let k = 0; while (n > 0 && n % 10 === 0) { n /= 10; k++; } return k; };

export function missingWork(p: Printed): MissingWork | null {
  if (!isWhole(p.known) || !isWhole(p.total) || typeof p.unknownFirst !== "boolean") return null;
  if (p.sign === "×") {
    if (p.known < 1 || p.total < 1 || p.total % p.known !== 0) return null;
    const answer = p.total / p.known;
    const frame: FrameStep = { id: "frame", kind: "missing-frame", sign: "×", known: p.known, unknownFirst: p.unknownFirst, total: p.total, inverse: "÷", from: p.total, by: p.known };
    const k = trailingZeros(p.known);
    const toBy = p.known / 10 ** k;
    const toFrom = p.total / 10 ** k;
    const operation: Operation = { kind: "divide", operands: [toFrom, toBy] };
    const zeros: ZerosStep[] = k > 0 ? [{ id: "zeros", kind: "drop-zeros", from: p.total, by: p.known, zeros: k, toFrom, toBy }] : [];
    if (toBy <= LONG_DIVISOR_MAX) return { method: k > 0 ? "zeros" : "divide", answer, operation, steps: [frame, ...zeros, ...workedSteps(operation)] };
    const trial = k === 0 ? trialStep(toBy, toFrom) : null;
    if (!trial) return null;
    return { method: "try", answer, operation, steps: [frame, trial, { id: "result", kind: "result", value: { type: "number", value: answer } }] };
  }
  if (p.sign === "−") {
    if (p.unknownFirst || p.total > p.known) return null;
    const operation: Operation = { kind: "subtract", operands: [p.known, p.total] };
    const frame: FrameStep = { id: "frame", kind: "missing-frame", sign: "−", known: p.known, unknownFirst: false, total: p.total, inverse: "−", from: p.known, by: p.total };
    return { method: "subtract", answer: p.known - p.total, operation, steps: [frame, ...workedSteps(operation)] };
  }
  return null;
}

const NUMBER = "(0|[1-9]\\d{0,5})";
const FORMS: readonly [RegExp, (m: RegExpExecArray) => Printed][] = [
  [new RegExp(`^${NUMBER} × \\? = ${NUMBER}$`), (m) => ({ sign: "×", known: Number(m[1]), unknownFirst: false, total: Number(m[2]) })],
  [new RegExp(`^\\? × ${NUMBER} = ${NUMBER}$`), (m) => ({ sign: "×", known: Number(m[1]), unknownFirst: true, total: Number(m[2]) })],
  [new RegExp(`^${NUMBER} − \\? = ${NUMBER}$`), (m) => ({ sign: "−", known: Number(m[1]), unknownFirst: false, total: Number(m[2]) })],
];

export function readPrinted(text: string): Printed | null {
  for (const [form, build] of FORMS) {
    const m = form.exec(text);
    if (m) return build(m);
  }
  return null;
}

export function frameOf(steps: unknown): FrameStep | null {
  const first = Array.isArray(steps) ? steps[0] : null;
  return typeof first === "object" && first !== null && (first as { kind?: unknown }).kind === "missing-frame" ? first as FrameStep : null;
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function partProblem(text: unknown, operation: unknown, steps: unknown, what: string): { problem: string } | { method: MissingMethod } {
  const frame = frameOf(steps);
  if (!frame) return { problem: `${what} has no framing step` };
  const work = missingWork(frame);
  if (!work) return { problem: `${what}: Maya has no method for this missing number` };
  if (text !== printedEquation(frame)) return { problem: `${what}'s framing step is not its printed equation` };
  if (!same(operation, work.operation) || !same(steps, work.steps)) return { problem: `${what}'s missing-number steps are not the steps code computes` };
  return { method: work.method };
}

export const isMissingNumber = (raw: unknown): boolean =>
  typeof raw === "object" && raw !== null && frameOf((raw as { steps?: unknown }).steps) !== null;

export function checkMissingNumber(raw: unknown, limits?: OperationLimits): PackageCheck | null {
  if (!isMissingNumber(raw)) return null;
  const p = raw as Record<string, unknown>;
  const failed = (reason: string): PackageCheck => ({ ok: false, status: "failed", reason });
  const target = partProblem(p.text, p.operation, p.steps, "the question");
  if ("problem" in target) return failed(target.problem);
  const easier = p.easierExample;
  if (typeof easier !== "object" || easier === null) return failed("the package has no easier example");
  const e = easier as Record<string, unknown>;
  const example = partProblem(e.text, e.operation, e.steps, "the easier example");
  if ("problem" in example) return failed(example.problem);
  if (example.method !== target.method) return failed("the easier example is not found the same way as the question");
  const plain = (op: unknown) => workedSteps(op as Operation);
  const base = { ...p, steps: plain(p.operation), easierExample: { ...e, steps: plain(e.operation) } };
  const check = checkQuestionPackage(base, undefined, limits);
  if (check.ok) return { ok: true, status: "checked", package: raw as QuestionPackage };
  return check.status === "not-checked" ? { ...check, package: raw as QuestionPackage } : check;
}

export function missingScope(st: WorkedStep): ["add" | "multiply" | "divide" | "subtract", number[]][] {
  switch (st.kind) {
    case "try-factor":
      return [
        ...st.tries.map((t): ["multiply", number[]] => ["multiply", [st.factor, t.value]]),
        ...st.tries.map((t): ["multiply", number[]] => ["multiply", [st.round, t.value]]),
        ...st.tries.map((t): ["divide", number[]] => ["divide", [st.round * t.value, st.round]]),
        ["divide", [st.total, st.round]],
      ];
    case "missing-frame": {
      const work = missingWork(st);
      if (!work) return [];
      return st.sign === "×"
        ? [["divide", [st.from, st.by]], ["multiply", [st.known, work.answer]]]
        : [["subtract", [st.from, st.by]], ["subtract", [st.known, work.answer]], ["add", [work.answer, st.total]]];
    }
    case "drop-zeros":
      return [["divide", [st.from, st.by]], ["divide", [st.toFrom, st.toBy]]];
    default:
      return [];
  }
}

export interface FramedLines {
  printed: string;
  inverse: string;
  reason: string;
  method: MissingMethod;
  zeros: ZerosStep | null;
  trial: TrialStep | null;
}

export function framedLines(steps: readonly WorkedStep[]): FramedLines | null {
  const frame = frameOf(steps);
  const work = frame ? missingWork(frame) : null;
  if (!frame || !work) return null;
  const zeros = steps.find((s): s is ZerosStep => s.kind === "drop-zeros") ?? null;
  const trial = steps.find((s): s is TrialStep => s.kind === "try-factor") ?? null;
  return { printed: printedEquation(frame), inverse: inverseText(frame), reason: reasonText(frame), method: work.method, zeros, trial };
}

function reasonText(f: FrameStep): string {
  if (f.sign === "−") return `${f.known} take away the missing number is ${f.total}`;
  return f.unknownFirst ? `The missing number times ${f.known} makes ${f.total}` : `${f.known} times the missing number makes ${f.total}`;
}

export const MISSING_TEMPLATES = {
  "invite.frame": [
    "{Reason}. So the missing number is {inverse}. Let's start with {where}. What can you do there?",
    "{Reason}. To find the missing number, work out {inverse}. Let's look at {where} first.",
    "{Reason}. That means the missing number is {inverse}. Start with {where}. What do you think?",
    "{Reason}. So work out {inverse} to find it. First, {where}. What would you do?",
    "{Reason}. We find the missing number with {inverse}. Start with {where}.",
    "The missing number is {inverse}. Start with {where}.",
  ],
  "invite.frame.zeros": [
    "{Reason}. So the missing number is {inverse}. Take {zeros} off both numbers. That gives {reduced}.",
    "{Reason}. To find it, work out {inverse}. Take {zeros} off both numbers. Now it's {reduced}.",
    "{Reason}. That means the missing number is {inverse}. Take {zeros} off both to get {reduced}.",
    "{Reason}. So work out {inverse}. Take {zeros} off both numbers. That makes {reduced}.",
    "{Reason}. We find it with {inverse}. Take {zeros} off both numbers. We get {reduced}.",
    "The missing number is {inverse}. That is {reduced}.",
  ],
  "invite.frame.try": [
    "{Reason}. So the missing number is {inverse}. Try a number for it. What is {factor} times your number?",
    "{Reason}. To find it, work out {inverse}. Pick a number to try. Multiply {factor} by it.",
    "{Reason}. That means the missing number is {inverse}. Let's try a number. What do you get for {factor} times it?",
    "{Reason}. So work out {inverse}. Guess a number first. Then work out {factor} times it.",
    "{Reason}. We find it with {inverse}. Choose a number. Then multiply it by {factor}.",
    "The missing number is {inverse}. Try a number for it.",
  ],
  "frame.why": [
    "{Reason}. That is why we work out {inverse}.",
    "{Reason}. So {inverse} gives the missing number.",
    "Here's why. {Reason}. So we work out {inverse}.",
    "{Reason}. Working out {inverse} finds the missing number.",
    "Because {reason}. So the missing number is {inverse}.",
  ],
  "trial.why": [
    "Dividing by {factor} in your head is hard. Multiplying is easier. So we try a number and multiply it by {factor}.",
    "{Reason}. Multiplying by {factor} is easier than dividing. So we try a number and check it.",
    "It's hard to divide by {factor}. It's easier to multiply. So we try a number and check {factor} times it.",
    "We try numbers because multiplying is easier than dividing by {factor}. Each try shows if we need bigger or smaller.",
    "{Reason}. A try times {factor} shows if the number is too big or too small.",
  ],
  "invite.frame.heard": [
    "Yes! The missing number is {inverse}. Let's start with {where}. What can you do there?",
    "That's right: {inverse}. Let's look at {where} first.",
    "Yes, {inverse} finds it. Start with {where}. What do you think?",
    "Good thinking: {inverse}. First, {where}. What would you do?",
    "Yes! We work out {inverse}. Start with {where}.",
    "Yes! The missing number is {inverse}. Start with {where}.",
  ],
  "invite.frame.heard.zeros": [
    "Yes! The missing number is {inverse}. Take {zeros} off both numbers. That gives {reduced}.",
    "That's right: {inverse}. Take {zeros} off both. Now it's {reduced}.",
    "Yes, {inverse} finds it. Take {zeros} off both numbers to get {reduced}.",
    "Good thinking: {inverse}. Take {zeros} off both numbers. That makes {reduced}.",
    "Yes! We work out {inverse}. Take {zeros} off both numbers. We get {reduced}.",
    "Yes! The missing number is {inverse}. That is {reduced}.",
  ],
  "invite.frame.heard.try": [
    "Yes! The missing number is {inverse}. Try a number for it. What is {factor} times your number?",
    "That's right: {inverse}. Pick a number to try. Multiply {factor} by it.",
    "Yes, {inverse} finds it. Let's try a number. What do you get for {factor} times it?",
    "Good thinking: {inverse}. Guess a number first. Then work out {factor} times it.",
    "Yes! We work out {inverse}. Choose a number. Then multiply it by {factor}.",
    "Yes! The missing number is {inverse}. Try a number for it.",
  ],
  "invite.zeros": [
    "Take {zeros} off both numbers. That gives {reduced}. Let's start with {where}.",
    "Take {zeros} off both numbers. Now it's {reduced}. Start with {where}.",
    "Take {zeros} off both numbers to get {reduced}. Then look at {where}.",
    "Take {zeros} off both. That makes {reduced}. First, {where}.",
    "Take {zeros} off both numbers. We get {reduced}. Start with {where}.",
  ],
  "try.target.frame": [
    "Now you try yours: {expr}. To find the missing number, work out {inverse}.",
    "Your turn! Try {expr}. Work out {inverse} to find the missing number.",
    "Can you try {expr} the same way? The missing number is {inverse}.",
    "Now it's your turn with {expr}. Find the missing number with {inverse}.",
    "Over to you! Try {expr}. Work out {inverse} the same way.",
  ],
} as const satisfies Record<string, readonly string[]>;

export type MissingKey = keyof typeof MISSING_TEMPLATES;

export type FrameState = "due" | "heard" | "done";

export function frameState(steps: readonly WorkedStep[], maya: readonly string[], child: readonly string[]): FrameState {
  const f = framedLines(steps);
  const frame = frameOf(steps);
  if (!f || !frame || maya.some((t) => t.includes(f.inverse))) return "done";
  return child.some((t) => saysInverse(frame, t)) ? "heard" : "due";
}

const INVERSE_LEADS = /^(?:(?:so|then|okay|ok|um)\s+)?(?:(?:i|we|you)\s+(?:do|would do|can do|need to do|have to do|work out)\s+|it's\s+|do\s+)?/;

export function saysInverse(frame: FrameStep, text: string): boolean {
  const body = wholeTurn(text);
  if (body === null) return false;
  const rest = body.replace(INVERSE_LEADS, "").replace(/^divide\s+(.+?)\s+by\s+(.+)$/, "$1 divided by $2");
  const e = completeExpression(rest);
  const kind = frame.inverse === "÷" ? "divide" : "subtract";
  return !!e && e.operation === kind && e.operands.length === 2
    && e.operands[0].type === "number" && e.operands[0].value === frame.from && e.operands[1].type === "number" && e.operands[1].value === frame.by;
}

export function frameLead(f: FramedLines, state: FrameState): string | null {
  if (state === "done") return null;
  const zeros = f.zeros ? ` That is ${reducedText(f.zeros)}.` : "";
  return state === "heard" ? `Yes! The missing number is ${f.inverse}.${zeros}` : `The missing number is ${f.inverse}.${zeros}`;
}

export function frameWhy(f: FramedLines): { key: MissingKey; vars: Record<string, string | number> } {
  const Reason = f.reason[0].toUpperCase() + f.reason.slice(1);
  return f.trial ? { key: "trial.why", vars: { factor: f.trial.factor, Reason } } : { key: "frame.why", vars: { Reason, reason: f.reason, inverse: f.inverse } };
}

export function frameInvite(f: FramedLines, where: string, state: FrameState = "due"): { key: MissingKey; vars: Record<string, string | number> } | null {
  const why = { Reason: f.reason[0].toUpperCase() + f.reason.slice(1), inverse: f.inverse };
  const zeros = f.zeros ? { zeros: zerosText(f.zeros.zeros), reduced: reducedText(f.zeros) } : null;
  if (state === "done") return zeros ? { key: "invite.zeros", vars: { ...zeros, where } } : null;
  const tail = state === "heard" ? ".heard" : "";
  if (f.trial) return { key: `invite.frame${tail}.try` as MissingKey, vars: { ...why, factor: f.trial.factor } };
  if (zeros) return { key: `invite.frame${tail}.zeros` as MissingKey, vars: { ...why, ...zeros } };
  return { key: `invite.frame${tail}` as MissingKey, vars: { ...why, where } };
}
