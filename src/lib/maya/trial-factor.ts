import type { AnswerValue, MissingNumberStep } from "@/lib/question-package";
import { bracketText } from "./missing-number-text";
import { plainNumber, wholeValue, wholeYes } from "./numbers";

export type TrialStep = Extract<MissingNumberStep, { kind: "try-factor" }>;

export const TRIAL_RANGE = { min: 1, max: 10 } as const;
export const TRIAL_MAX_VALUE = 9;

export const roundToHundred = (n: number): number => Math.max(100, Math.round(n / 100) * 100);

export function trialStep(factor: number, total: number, id = "try"): TrialStep | null {
  if (![factor, total].every((n) => Number.isSafeInteger(n) && n >= 1) || total % factor !== 0) return null;
  const value = total / factor;
  if (value < 1 || value > TRIAL_MAX_VALUE) return null;
  const tries = [];
  for (let v = TRIAL_RANGE.min; v <= TRIAL_RANGE.max; v++) tries.push({ value: v, product: factor * v });
  return { id, kind: "try-factor", factor, total, round: roundToHundred(factor), tries, value };
}

export const TRIAL_TEMPLATES = {
  "invite.try": [
    "Try a number for the missing number. What is {factor} times your number?",
    "Pick a number to try. Multiply {factor} by it. What do you get?",
    "Let's try a number. What do you get for {factor} times it?",
    "Choose a number for the missing number. Then multiply it by {factor}.",
    "Guess a number first. Then work out {factor} times it.",
  ],
  "trial.point": [
    "Pick a number for the missing number. Multiply {factor} by it. Do you get {total}?",
    "Try one number. Work out {factor} times it. Is it {total}?",
    "Choose a number to try. Multiply it by {factor}. Check it against {total}.",
    "Guess a number. Then work out {factor} times it. Is that {total}?",
    "Try a number. Does {factor} times that number make {total}?",
  ],
  "trial.round": [
    "{factor} is close to {round}. About how many {round}s make {total}?",
    "Round {factor} to {round}. About how many {round}s are close to {total}?",
    "Think of {factor} as about {round}. How many {round}s get close to {total}?",
    "{factor} is near {round}. About how many {round}s make {total}? Try that number.",
    "Use {round} to guess. About how many {round}s make {total}?",
  ],
  "trial.big": [
    "{factor} × {guess} = {product}. That is more than {total}. Try a smaller number.",
    "{factor} × {guess} = {product}. That is too big. Try a smaller number.",
    "{factor} × {guess} makes {product}. That is more than {total}. Go smaller.",
    "{factor} × {guess} = {product}. {product} is bigger than {total}. Try a smaller number.",
    "Let's check: {factor} × {guess} = {product}. That is too big. Try a smaller number.",
  ],
  "trial.right": [
    "Yes! {factor} times your number makes {total}.",
    "That's right. Your number times {factor} makes {total}.",
    "Yes, that works. {factor} times it is {total}.",
    "Exactly! Your number works. {factor} times it makes {total}.",
    "Nice. {factor} times your number is {total}.",
  ],
  "invite.result.try": [
    "So what is the missing number?",
    "Now say the missing number.",
    "What is the missing number?",
    "So the missing number is what?",
    "Tell me the missing number.",
  ],
  "trial.small": [
    "{factor} × {guess} = {product}. That is less than {total}. Try a bigger number.",
    "{factor} × {guess} = {product}. That is too small. Try a bigger number.",
    "{factor} × {guess} makes {product}. That is less than {total}. Go bigger.",
    "{factor} × {guess} = {product}. {product} is smaller than {total}. Try a bigger number.",
    "Let's check: {factor} × {guess} = {product}. That is too small. Try a bigger number.",
  ],
} as const satisfies Record<string, readonly string[]>;

export type TrialKey = keyof typeof TRIAL_TEMPLATES;
type Vars = Record<string, string | number>;

export interface TrialLine {
  line: "step.invite" | "step.point" | "step.operation" | "check.not_yet" | "check.right_step";
  key: TrialKey;
  vars: Vars;
  level?: 0 | 1 | 2;
  heard?: string;
}

export function trialHelp(step: TrialStep): TrialLine[] {
  const { factor, total, round } = step;
  return [
    { line: "step.invite", key: "invite.try", vars: { factor }, level: 0 },
    { line: "step.point", key: "trial.point", vars: { factor, total }, level: 1 },
    { line: "step.operation", key: "trial.round", vars: { factor, round, total }, level: 2 },
  ];
}

export function trialFeedback(step: TrialStep): TrialLine[] {
  return step.tries.filter((t) => t.value !== step.value).map((t) => ({
    line: "check.not_yet",
    key: t.product > step.total ? "trial.big" : "trial.small",
    vars: { factor: step.factor, guess: t.value, product: t.product, total: step.total },
    heard: String(t.value),
  }));
}

export const showTrial = (step: TrialStep): string => bracketText(step);

export const shownTry = (step: TrialStep): number => (step.value > 1 ? step.value - 1 : step.value + 1);

export function shownNumbers(step: TrialStep): { all: number[]; own: number[] } {
  const t = shownTry(step);
  return { all: [step.factor, t, step.factor * t, step.total], own: [t, step.factor * t] };
}

export const TRIAL_RESULT_KEY = "invite.result.try" as const;

export function wholeProduct(body: string): { operands: [number, number]; product: number } | null {
  const m = /^(.+?)\s*(?:\s(?:is|equals|makes|make)\s|=)\s*(.+)$/.exec(body);
  if (!m) return null;
  const operands = m[1].split(/\s*[×*]\s*|\s+(?:times|x)\s+/).map(plainNumber);
  const product = plainNumber(m[2]);
  return product !== null && operands.length === 2 && operands.every((n) => n !== null) ? { operands: operands as [number, number], product } : null;
}

export function trialHeard(step: TrialStep, body: string, value: AnswerValue, asked: AnswerValue | null, copy: boolean): boolean {
  if (copy || value.type !== "number" || value.value !== step.value) return false;
  const yes = wholeYes(body);
  if (yes) return asked?.type === "number" && asked.value === step.value && (yes.value === null || yes.value === step.value);
  const bare = wholeValue(body);
  if (bare !== null) return bare === step.value;
  const product = wholeProduct(body);
  if (!product) return false;
  const [a, b] = [...product.operands].sort((x, y) => x - y);
  const [c, d] = [step.factor, step.value].sort((x, y) => x - y);
  return a === c && b === d && product.product === step.total;
}

export const trialRight = (step: TrialStep): TrialLine => ({ line: "check.right_step", key: "trial.right", vars: { factor: step.factor, total: step.total } });

export const trialEquation = (step: TrialStep): string => `${step.factor} × ${step.value} = ${step.total}`;
