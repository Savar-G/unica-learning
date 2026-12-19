import type { AnswerValue, WorkedStep } from "@/lib/question-package";
import { wholeTurn, wholeYes } from "./numbers";

const DIGIT_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const UNIT: Record<string, string> = {
  ones: "one", tens: "ten", hundreds: "hundred", thousands: "thousand", "ten thousands": "ten thousand", "hundred thousands": "hundred thousand", millions: "million",
};

function digitOf(token: string): number | null {
  if (/^\d$/.test(token)) return Number(token);
  const i = DIGIT_WORDS.indexOf(token);
  return i >= 0 ? i : null;
}

export function digitTemplate(body: string, place: string): number | null {
  const own = `(?:${place}|${UNIT[place] ?? place})`;
  const d = "(\\d|zero|one|two|three|four|five|six|seven|eight|nine)";
  const forms = [
    `${d}`, `it['’]?s ${d}`, `it is ${d}`, `it['’]?s a ${d}`, `i got ${d}`, `the digit is ${d}`, `${d} is the digit`,
    `the ${place} digit is ${d}`, `${d} ${own}`,
  ];
  for (const f of forms) {
    const m = new RegExp(`^${f}$`).exec(body);
    if (m) return digitOf(m[1]);
  }
  return null;
}

export function placeStepHeard(input: {
  text: string;
  uncertain: boolean;
  step: Extract<WorkedStep, { kind: "read-digit" }>;
  value: AnswerValue;
  copy: boolean;
  asked: AnswerValue | null;
}): boolean {
  const { step, value } = input;
  if (input.uncertain || input.copy || value.type !== "number" || value.value !== step.digit) return false;
  const body = wholeTurn(input.text);
  if (body === null) return false;
  const yes = wholeYes(body);
  if (yes) return input.asked?.type === "number" && input.asked.value === step.digit && (yes.value === null || yes.value === step.digit);
  return digitTemplate(body, step.place) === step.digit;
}

export function asksPlace(text: string): boolean {
  const t = text.toLowerCase().replace(/’/g, "'");
  const place = /\b(?:place|places|column|ones|tens|hundreds|thousands|millions)\b/.test(t);
  const question = /\b(?:which|where|what|what's|whats|how|is it)\b/.test(t) && (/\?/.test(t) || /^\s*(?:which|where|what|what's|whats|how)\b/.test(t));
  const why = /\bwhy\b/.test(t) && (/\?/.test(t) || /^\s*why\b/.test(t));
  return (place && question) || why;
}
