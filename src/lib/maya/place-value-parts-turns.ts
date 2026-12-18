import type { AnswerValue, WorkedStep } from "@/lib/question-package";
import { plainNumber, wholeTurn, wholeYes } from "./numbers";

type Bigger = Extract<WorkedStep, { kind: "bigger" }>;
type Worth = Extract<WorkedStep, { kind: "place-worth" }>;

const DIGIT = "(\\d|zero|one|two|three|four|five|six|seven|eight|nine)";
const DIGIT_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const digitOf = (token: string): number | null => (/^\d$/.test(token) ? Number(token) : DIGIT_WORDS.includes(token) ? DIGIT_WORDS.indexOf(token) : null);
const UNIT: Record<string, string> = {
  ones: "one", tens: "ten", hundreds: "hundred", thousands: "thousand", "ten thousands": "ten thousand", "hundred thousands": "hundred thousand", millions: "million",
};

export function biggerTemplate(body: string, step: Bigger): number | null {
  const forms = [`${DIGIT}`, `it['’]?s ${DIGIT}`, `it is ${DIGIT}`, `the ${DIGIT}`, `${DIGIT} is bigger`, `${DIGIT} is more`, `${DIGIT} is the bigger digit`, `${DIGIT} is bigger than ${DIGIT}`];
  for (const f of forms) {
    const m = new RegExp(`^${f}$`).exec(body);
    if (!m) continue;
    const d = digitOf(m[1]);
    if (d === null || (d !== step.a && d !== step.b)) return null;
    if (m[2] !== undefined && digitOf(m[2]) !== (d === step.a ? step.b : step.a)) return null;
    return d;
  }
  return null;
}

function wholeNumber(text: string): number | null {
  const t = text.trim();
  if (/^\d{1,3}(?:[, ]\d{3})+$/.test(t)) return Number(t.replace(/[, ]/g, ""));
  return plainNumber(t);
}

export function worthTemplate(body: string, step: Worth): number | null {
  const V = "(.+)";
  const place = `(?:${step.place}|${UNIT[step.place] ?? step.place})`;
  const forms: { re: string; digit?: number; worth?: number }[] = [
    { re: `${V}` }, { re: `it['’]?s ${V}` }, { re: `it is ${V}` }, { re: `i got ${V}` }, { re: `it['’]?s worth ${V}` }, { re: `${V} is the value` },
    { re: `the value is ${V}` }, { re: `${DIGIT} times ${V} is ${V}`, digit: 1, worth: 2 }, { re: `${DIGIT} (?:×|x) ${V} = ${V}`, digit: 1, worth: 2 },
    { re: `${DIGIT} ${place} (?:is|is worth|makes) ${V}`, digit: 1 },
  ];
  for (const f of forms) {
    const m = new RegExp(`^${f.re}$`).exec(body);
    if (!m) continue;
    if (f.digit !== undefined && digitOf(m[f.digit]) !== step.digit) continue;
    if (f.worth !== undefined && wholeNumber(m[f.worth]) !== step.worth) continue;
    const v = wholeNumber(m[m.length - 1]);
    if (v !== null) return v;
  }
  return null;
}

export function partsStepHeard(input: { text: string; uncertain: boolean; step: Bigger | Worth; value: AnswerValue; copy: boolean; asked: AnswerValue | null }): boolean {
  const { step, value } = input;
  const total = step.kind === "bigger" ? step.bigger : step.value;
  if (input.uncertain || input.copy || value.type !== "number" || value.value !== total) return false;
  const body = wholeTurn(input.text);
  if (body === null) return false;
  const yes = wholeYes(body);
  if (yes) return input.asked?.type === "number" && input.asked.value === total && (yes.value === null || yes.value === total);
  return (step.kind === "bigger" ? biggerTemplate(body, step) : worthTemplate(body, step)) === total;
}

export const partsStepTotal = (step: Bigger | Worth): number => (step.kind === "bigger" ? step.bigger : step.value);
