import type { BookItem } from "../../contract";
import { lcm } from "../../shapes/fraction";
import { valueOf } from "../../shapes/fraction-read";
import { isRecord } from "../../shapes/shape";
import { identityExerciseProblem } from "../content-rules";
import { wholeNumberGroups } from "../fixed-projection-answer-leaks";
import { groupCount, magnitude, normalizeMath, numbers, readableFace } from "./numbers";
import { storyParts } from "./variety";
import type { Report } from "./types";

const fraction = /\d+\/\d+/;
const mixed = /\b\d+ \d+\/\d+/;
const decimal = /\d\.\d/;
const operationCount = (text: string) => (text.match(/[+×÷−]|\s-\s/g) ?? []).length;

export function topicFits(topic: string, item: BookItem): boolean {
  const prompt = normalizeMath(readableFace(item.face));
  if (item.face.kind === "story") return true;
  const groups = groupCount(prompt);
  const operations = operationCount(prompt);
  switch (topic) {
    case "6-1": return item.face.kind === "column" && prompt.includes("×") || fraction.test(prompt);
    case "6-2": return fraction.test(prompt) && operations >= 1;
    case "6-3": return fraction.test(prompt) && /[×÷]/.test(prompt);
    case "6-4": return /^LCM/i.test(prompt) || fraction.test(prompt);
    case "6-5": return mixed.test(prompt) && operations >= 2;
    case "6-6": return fraction.test(prompt) && /[+-]/.test(prompt) && operations >= 2;
    case "6-7": return groups.count >= 1 && /[×÷]/.test(prompt);
    case "6-8": return /[×÷]/.test(prompt) && /[+-]/.test(prompt);
    case "6-9": return operations >= 2;
    case "6-10": return fraction.test(prompt) && operations >= 2;
    case "6-11": return groups.count >= 2;
    case "6-12": return groups.count >= 1;
    case "6-13": return groups.depth >= 2;
    case "6-14": return decimal.test(prompt) || item.answer.parts.some(part => part.kind === "place-name");
    case "6-15": return operations > 1;
    case "6-16": return fraction.test(prompt) && groups.count >= 1;
    case "6-17": return fraction.test(prompt);
    case "6-18": return /\b[xn]\b|□/.test(prompt);
    case "6-19": return /[+×]/.test(prompt) && !/[-÷]/.test(prompt);
    case "6-20": return fraction.test(prompt) || decimal.test(prompt);
    default: return true;
  }
}

export function newSkill(item: BookItem, previous?: string): string {
  const prompt = normalizeMath(readableFace(item.face));
  const groups = groupCount(prompt);
  if (item.face.kind === "story") return "story";
  if (previous === "6-13" && groups.depth >= 2) return "nested groups";
  if (previous === "6-19") return prompt.includes("×") ? "decimal multiplication" : prompt.includes("-") ? "decimal subtraction" : "decimal addition";
  return `${item.shape}, ${groups.depth > 1 ? "nested" : groups.count > 1 ? "two groups" : groups.count ? "one group" : "ungrouped"}`;
}

export function checkTrivial(item: BookItem, report: Report) {
  const prompt = normalizeMath(readableFace(item.face));
  const identity = identityExerciseProblem(item.face, false);
  if (identity) report("R4", "identity-operation", identity, item.number);
  if (item.shape === "frac.to-mixed" && isRecord(item.question) &&
      typeof item.question.top === "number" && item.question.top === item.question.bottom) {
    report("R4", "identity-quotient", prompt, item.number);
  }
  const answers = item.answer.parts.map(part => valueOf(normalizeMath(part.value)));
  if (answers.some(answer => answer?.top === BigInt(0))) report("R4", "zero-answer", prompt, item.number);
  const ownDecimal = /^\s*1\.(\d+)\s*-\s*(\d+\/\d+|0\.\d+)/.exec(prompt);
  if (ownDecimal && magnitude(`0.${ownDecimal[1]}`) === magnitude(ownDecimal[2]) && answers.some(answer => answer?.top === BigInt(1) && answer.bottom === BigInt(1))) {
    report("R4", "decimal-part-of-one", prompt, item.number);
  }
  for (const group of wholeNumberGroups(prompt)) report("R4", "whole-group", `(${group.group}) = ${group.value}`, item.number);
  if (item.face.kind === "story" && isRecord(item.question) && isRecord(item.question.solver) &&
    isRecord(item.question.solver.rational)) {
    const { formula, operands } = item.question.solver.rational;
    if (typeof formula === "string" && Array.isArray(operands)) {
      const expression = formula.replace(/\b[a-z]\b/g, key => String(operands[key.charCodeAt(0) - 97] ?? key));
      for (const group of wholeNumberGroups(expression)) report("R4", "whole-story-group", `(${group.group}) = ${group.value}`, item.number);
    }
  }
  const storedEquation = isRecord(item.question) && typeof item.question.equation === "string" ? item.question.equation : prompt;
  const right = storedEquation.split("=").at(1)?.split(",")[0].trim() ?? "";
  const rhs = valueOf(right);
  const solvesForX = item.shape === "eq.fraction-inverse" && !/\bWork out\b/i.test(storedEquation);
  if (rhs?.bottom === BigInt(1) && (solvesForX || /[+×÷/-]/.test(right))) report("R4", "whole-right-side", right, item.number);
  if (/\bLCM\s*\(/i.test(prompt) && item.sheetId !== "l6-t04-s01") {
    const operands = numbers(prompt).map(Number);
    const whole = operands.reduce(lcm, 1);
    for (const [index, number] of operands.entries()) {
      if (number > 0 && operands.filter((_, i) => i !== index).reduce(lcm, 1) === whole) {
        report("R4", "redundant-lcm-input", `Removing ${number} leaves the same LCM in ${prompt}`, item.number);
      }
    }
  }
  if (numbers(prompt).some(number => /\.\d*0$/.test(number))) report("R4", "trailing-decimal-zero", prompt, item.number);
}

export const PROPOSED_MEASURE_RANGES = [
  { unit: /^(?:L|lit(?:re|er)s?)$/i, context: /\b(?:bulk delivery|bulk tank)\b/i, minimum: 5, maximum: 200, label: "bulk liquid (L)" },
  { unit: /^(?:L|lit(?:re|er)s?)$/i, context: /\bpaint\b/i, minimum: 0.25, maximum: 20, label: "paint (L)" },
  { unit: /^(?:L|lit(?:re|er)s?)$/i, context: /\bwater\b/i, minimum: 0.75, maximum: 50, label: "water (L)" },
  { unit: /^(?:L|lit(?:re|er)s?)$/i, context: /./, minimum: 0.125, maximum: 50, label: "other liquid (L)" },
  { unit: /^(?:m|met(?:re|er)s?)$/i, context: /\b(?:ribbon|string|rope|fabric)\b/i, minimum: 0.1, maximum: 50, label: "ribbon/string/rope/fabric (m)" },
  { unit: /^(?:kg|kilograms?)$/i, context: /./, minimum: 0.1, maximum: 50, label: "packaged mass (kg)" },
] as const;
const quantityWithUnit = /((?:\d+ )?\d+\/\d+|\d+(?:\.\d+)?)\s+(lit(?:re|er)s?|met(?:re|er)s?|kilograms?|kg|L|m)\b/gi;
const fractionStoryTopics = new Set(["6-2","6-3","6-4","6-5","6-6","6-7","6-8","6-9","6-10","6-11","6-12","6-13","6-14","6-15","6-16","6-17","6-18","6-20"]);

export function checkStory(item: BookItem, topic: string, report: Report) {
  if (item.face.kind !== "story") return;
  const { text, setup, ask } = storyParts(item);
  for (const [quantity, whole, top, bottom] of text.matchAll(/(?<!\d)(?:(\d+) )?(\d+)\/(\d+)(?!\d)/g)) {
    if (!whole && Number(top) >= Number(bottom)) report("R5", "improper-story-fraction", quantity, item.number);
  }
  for (const [, verb, amount] of text.matchAll(/\bThere (is|are) ((?:\d+ )?\d+\/\d+|\d+(?:\.\d+)?)/gi)) {
    if ((magnitude(amount) <= 1) === (verb.toLowerCase() === "are")) report("R5", "there-agreement", `There ${verb} ${amount}`, item.number);
  }
  for (const [phrase, amount, unit] of text.matchAll(quantityWithUnit)) {
    const range = PROPOSED_MEASURE_RANGES.find(row => row.unit.test(unit) && row.context.test(text));
    if (range && (magnitude(amount) < range.minimum || magnitude(amount) > range.maximum)) {
      report("R5", "proposed-realism-range", `${phrase}; proposed ${range.label} range ${range.minimum}–${range.maximum}`, item.number);
    }
  }
  if (fractionStoryTopics.has(topic) && !fraction.test(text) || /^(?:Add|Combine) .*?\b(?:then (?:keep|take)|convert the decimal)\b/i.test(text) && !fraction.test(text.split(/then (?:keep|take)|convert the decimal/i)[0])) report("R5", "fraction-story-without-fraction", text, item.number);
  if (/\b(?:(?:write|give|show|what) (?:an? |the )?expression)\b/i.test(ask) &&
    item.answer.parts.every(part => part.kind !== "simplified-expression")) report("R5", "expression-in-number-box", ask, item.number);
  const references = ask.matchAll(/\b(?:this|that|the|next|remaining) (?:next )?(job|order|delivery|batch|bottle|box|roll|ribbon|tank|jug|jar|bag|tray)\b/gi);
  for (const [reference, noun] of references) {
    if (!new RegExp(`\\b${noun}(?:s|es)?\\b`, "i").test(setup)) report("R5", "unintroduced-reference", reference, item.number);
  }
  const subjectless = /(?:^|[.!] )For (?:another|a second|the next) job, use\b/i.test(text);
  if (subjectless) report("R5", "unintroduced-reference", "Second job switches to an unassigned imperative", item.number);
  if (/^After combining amounts\b/i.test(text)) {
    report("R5", "unintroduced-reference", "Opening refers to a combination it has not described", item.number);
  }
  if (/\bnext job\b/i.test(ask) && !/\bnext job\b/i.test(setup)) {
    report("R5", "unintroduced-reference", "Question switches to a next job the setup does not name", item.number);
  }
  if (/\b(?:is used|do they use)\b/i.test(ask) && /\b(?:sets? aside|keeps?)\b/i.test(setup) && !/\buse[sd]?\b/i.test(setup)) {
    report("R5", "unintroduced-reference", "Question asks about use after the story only sets a quantity aside", item.number);
  }
  if (/\bset aside\b/i.test(ask) && /\bkeeps?\b/i.test(setup) && !/\bset aside\b/i.test(setup)) {
    report("R5", "unintroduced-reference", "Question changes ‘keep’ to ‘set aside’", item.number);
  }
  if (/\b(?:is left|remains)\b/i.test(ask) && isRecord(item.question) && isRecord(item.question.solver) && item.question.solver.op === "×") {
    report("R5", "unintroduced-reference", "Question asks for the remainder but the stored operation gives a share", item.number);
  }
  if (/\b(?:deliveries of \w+ contain|parts of an order of|order of water|a supply has|boxes' worth|after combining amounts)\b/i.test(text)) {
    report("R5", "unclear-story-phrase", text, item.number);
  }
  if (/\s+,/.test(readableFace(item.face))) report("R5", "space-before-comma", text, item.number);
}
