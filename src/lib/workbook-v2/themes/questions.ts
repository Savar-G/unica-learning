// Reads one defined question: its slots, its formula, its unit and its approved phrasings. The formula is worked for every
// choice of numbers that the slots allow, so that no book can meet a step that a child cannot write.
import { isPrintable } from "../contract";
import { notationNumbers, notationText, readNotation } from "../notation";
import { FieldReader, isId } from "../bank/fields";
import { evaluateExpression } from "../shapes/rational-expression";
import { isRecord } from "../shapes/shape";
import { isPlural, isRegionWord, isScenarioWord, isSingular, PLACEHOLDER } from "./fill";
import { choiceCount, eachChoice, slotRange } from "./ranges";
import { exprFractions, exprHasSlot } from "./solver";
import { isFixedStory, isStoryAddend, readStoryExpr, solveStory, type FixedStory } from "./fraction-story";
import { rationalSlot } from "./rational-story";
import type { DefinedQuestion, Phrasing, PhrasingToken, SlotRange } from "./types";

/** A defined question has at least this many approved phrasings, so that a child meets it in other words. */
const MIN_PHRASINGS = 2;
/** The most choices of numbers that the check of a formula works through. A word problem has small numbers. */
const MAX_CHOICES = 10_000;
const MAX_NUMBER = 9999;
const SLOT_NAME = /^[a-z][a-z0-9-]{0,31}$/;

function readSlot(r: FieldReader, at: string, raw: unknown): SlotRange | null {
  const fields = r.object(at, raw, ["min", "max"], ["multipleOf"]);
  if (!fields) return null;
  const multipleOf = Object.hasOwn(fields, "multipleOf") ? fields.multipleOf : 1;
  const isNumber = (n: unknown, least: number): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= least && n <= MAX_NUMBER;
  const { min, max } = fields;
  if (!isNumber(min, 0) || !isNumber(max, 0) || min > max) r.problem(at, `min and max must be whole numbers from 0 to ${MAX_NUMBER}, with min not more than max`);
  else if (!isNumber(multipleOf, 1)) r.problem(at, "multipleOf must be a whole number, 1 or more");
  else {
    const aligned = slotRange({ min, max, multipleOf }, undefined);
    if (!aligned) r.problem(at, `no number from ${min} to ${max} is a multiple of ${multipleOf}`);
    else return aligned;
  }
  return null;
}

function readToken(r: FieldReader, at: string, raw: unknown): PhrasingToken | null {
  const kind = isRecord(raw) && Object.keys(raw).length === 1 ? (Object.hasOwn(raw, "word") ? "word" : Object.hasOwn(raw, "math") ? "math" : null) : null;
  const text = kind && isRecord(raw) ? raw[kind] : undefined;
  // Math may be typed notation: an object of nodes, never markup.
  if (kind === "math" && isRecord(text)) {
    const read = readNotation(text);
    if (!read.ok) r.problem(at, read.problem);
    else return { kind, text: notationText(read.notation), notation: read.notation };
    return null;
  }
  if (!kind || typeof text !== "string") r.problem(at, 'a token must be {"word": text} or {"math": text}');
  else if (text === "" || text.trim() !== text || text.includes("  ")) r.problem(at, `the token ${JSON.stringify(text)} must not be empty or have a space at its ends`);
  else if (kind === "word" && text.includes(" ")) r.problem(at, `the word "${text}" has a space: a word token is one word`);
  else if (!isPrintable(text)) r.problem(at, `the token "${text}" has a character that the fonts cannot print`);
  else return { kind, text };
  return null;
}

/**
 * The placeholders of a token in order, and its text outside them. Typed notation holds them only in its numbers: the
 * brackets and signs of its plain text (the bounds of an integral, ∫[[a],[b]]) are not written by the bank.
 */
const partsOf = ({ text, notation }: PhrasingToken) => {
  const source = notation ? notationNumbers(notation).join(" ") : text;
  return { names: [...source.matchAll(PLACEHOLDER)].map((m) => m[1]), outside: source.replace(PLACEHOLDER, "") };
};

/** What is wrong with the placeholders of a phrasing: each slot one time, only known names, matching fractions, and no digit of its own. */
function phrasingProblems(tokens: readonly PhrasingToken[], slots: Readonly<Record<string, SlotRange>>, formulaFractions: readonly string[] | null, fixed: FixedStory | null): string[] {
  const fixedFractions = fixed && "fractionSum" in fixed ? fixed.fractionSum : null;
  const operands = fixed && "rational" in fixed ? fixed.rational.operands : [];
  const problems: string[] = [];
  const seen = new Map<string, number>();
  for (const token of tokens) {
    const { kind, text } = token;
    const { names, outside } = partsOf(token);
    if (/\d/.test(outside) && !(fixedFractions && kind === "math" && isStoryAddend(text))) problems.push(`the token "${text}" has a digit, and only a slot prints a number`);
    if (kind === "word" && /[½¼¾]/.test(outside)) problems.push(`the word "${text}" has a fraction: a fraction must be a math token`);
    if (/[[\]]/.test(outside)) problems.push(`the token "${text}" has a bracket that is not a placeholder`);
    for (const name of names) {
      const fixedSlot = rationalSlot(name);
      if (fixedSlot >= 0 && fixedSlot < operands.length) {
        if (kind !== "math" || token.notation || text !== "[" + name + "]") problems.push("the operand [" + name + "] must be its own math token");
        seen.set(name, (seen.get(name) ?? 0) + 1);
      } else if (Object.hasOwn(slots, name)) seen.set(name, (seen.get(name) ?? 0) + 1);
      else if (!isScenarioWord(name) && !isRegionWord(name)) problems.push(`the placeholder [${name}] is not known`);
    }
  }
  // A number and the word after it, whether across two tokens or inside one math token: "1 boxes" and "4 box" cannot print.
  const joined = tokens.map((t) => t.text).join(" ");
  for (const [, first, next] of joined.matchAll(/\[([^[\]]+)\]\s+(?=\[([^[\]]+)\])/g)) {
    const operand = operands[rationalSlot(first)];
    if (operand !== undefined) {
      const value = evaluateExpression(operand);
      if (value && value.top === value.bottom && isPlural(next)) {
        problems.push("the operand [" + first + "] is 1 and the word after it is plural, [" + next + "]");
      }
      if (value && value.top !== value.bottom && isSingular(next)) {
        problems.push("the operand [" + first + "] is not 1 and the word after it is singular, [" + next + "]");
      }
      continue;
    }
    if (!Object.hasOwn(slots, first)) continue;
    const slot = slots[first];
    if (isPlural(next) && slot.min <= 1 && slot.max >= 1 && slot.multipleOf === 1) problems.push(`the slot "${first}" can be 1 and the word after it is plural, [${next}]`);
    if (isSingular(next) && (slot.min !== 1 || slot.max !== 1)) problems.push(`the slot "${first}" can be more than 1 and the word after it is singular, [${next}]`);
  }
  if (fixedFractions !== null) {
    const printed = tokens.filter(t => t.kind === "math" && isStoryAddend(t.text)).map(t => t.text);
    if (printed.join(", ") !== fixedFractions.join(", ")) problems.push("the math tokens must print each fractional addend in formula order");
    if (tokens.some(t => /[½¼¾]/.test(t.text))) problems.push("print fractional addends using the formula's fraction text");
  }
  if (operands.length && tokens.some(t => /[½¼¾]/.test(t.text))) problems.push("fixed rational operands must use their named math tokens");
  if (formulaFractions !== null) {
    const printed = tokens.flatMap((t) => t.text.match(/[½¼¾]/g) ?? []).sort();
    const wanted = [...formulaFractions].sort();
    if (printed.join(", ") !== wanted.join(", ")) problems.push(`the phrasing prints the fractions ${printed.join(", ") || "none"} and the formula has ${wanted.join(", ") || "none"}`);
  }
  const names = [...Object.keys(slots), ...operands.map((_, i) => "abcd"[i])];
  for (const name of names) {
    const count = seen.get(name) ?? 0;
    if (count !== 1) problems.push(`the slot "${name}" must be printed one time and it is printed ${count} times`);
  }
  return problems;
}

function readPhrasing(r: FieldReader, place: string, raw: unknown, index: number, slots: Readonly<Record<string, SlotRange>>, formulaFractions: readonly string[] | null, fixed: FixedStory | null): Phrasing | null {
  const at = isRecord(raw) && isId(raw.id) ? `${place}, phrasing "${raw.id}"` : `${place}, phrasing ${index + 1}`;
  const fields = r.object(at, raw, ["id", "tokens"]);
  if (!fields) return null;
  const id = r.id(at, fields);
  const list = r.list(at, fields, "tokens").map((token, i) => readToken(r, `${at}, token ${i + 1}`, token));
  const tokens = list.filter((t) => t !== null);
  if (tokens.length !== list.length || id === null) return null;
  const problems = phrasingProblems(tokens, slots, formulaFractions, fixed);
  for (const problem of problems) r.problem(at, problem);
  return problems.length === 0 && tokens.length > 0 ? { id, tokens } : null;
}

/** Works the formula for every choice of numbers and checks that the printed plural unit fits the answer. */
function solverProblem(question: Omit<DefinedQuestion, "phrasings">): string | null {
  const count = choiceCount(question.slots);
  if (count > MAX_CHOICES) return `the slots allow ${count} choices of numbers and the most is ${MAX_CHOICES}`;
  let problem: string | null = null;
  eachChoice(question.slots, (values) => {
    const solved = solveStory(question.solver, values);
    const shown = Object.entries(values).map(([name, value]) => `${name} ${value}`).join(", ");
    if (!solved.ok) problem = shown ? `with ${shown}: ${solved.problem}` : solved.problem;
    // The unit beside the answer area is plural, so the answer must never be 1.
    else if (solved.value === "1") problem = `${shown ? `with ${shown} ` : ""}the answer is 1, and the unit beside the answer area is plural`;
    return problem === null;
  });
  return problem;
}

export function readQuestion(r: FieldReader, raw: unknown, index: number): DefinedQuestion | null {
  const place = isRecord(raw) && isId(raw.id) ? `Question "${raw.id}"` : `Question ${index + 1}`;
  const fields = r.object(place, raw, ["id", "scenarioKind", "slots", "unit", "solver", "difficulty", "phrasings"], ["regions"]);
  if (!fields) return null;
  const before = r.problems.length;
  const id = r.id(place, fields);
  if (!isId(fields.scenarioKind)) r.problem(place, "scenarioKind must use only small letters, digits and dashes");
  const hasRegions = Object.hasOwn(fields, "regions");
  const regions = hasRegions ? fields.regions : null;
  if (hasRegions && (!Array.isArray(regions) || regions.length === 0 || regions.some((g) => typeof g !== "string") || new Set(regions).size !== regions.length)) r.problem(place, "regions must be a list of different region pack ids");
  const slotFields = isRecord(fields.slots) ? fields.slots : null;
  const fixed = isRecord(fields.solver) && (Object.hasOwn(fields.solver, "fractionSum") || Object.hasOwn(fields.solver, "rational"));
  if (!slotFields || (!fixed && Object.keys(slotFields).length === 0)) r.problem(place, "slots must be an object with 1 slot or more");
  const slots: Record<string, SlotRange> = {};
  for (const [name, value] of Object.entries(slotFields ?? {})) {
    if (!SLOT_NAME.test(name) || isScenarioWord(name)) r.problem(place, `the slot name "${name}" must start with a small letter, use small letters, digits and dashes, and not be a word of a scenario`);
    const slot = readSlot(r, `${place}, slot "${name}"`, value);
    if (slot) slots[name] = slot;
  }
  const { unit, difficulty } = fields;
  if (typeof unit !== "string" || !/^\[unit(\.[a-z][a-z0-9-]*)?\]$/.test(unit)) r.problem(place, 'unit must be "[unit]" of the scenario or "[unit.<name>]" of the region pack');
  if (typeof difficulty !== "number" || !Number.isSafeInteger(difficulty) || difficulty < 1) r.problem(place, "difficulty must be a whole number, 1 or more");
  const solver = readStoryExpr(fields.solver, Object.keys(slots));
  if (!solver.ok) r.problem(`${place}, solver`, solver.problem);
  else if (!isFixedStory(solver.expr) && !exprHasSlot(solver.expr)) r.problem(`${place}, solver`, "the formula must use a slot of the question");
  const formulaFractions = solver.ok && !isFixedStory(solver.expr) ? exprFractions(solver.expr) : null;
  const fixedStory = solver.ok && isFixedStory(solver.expr) ? solver.expr : null;
  const list = r.list(place, fields, "phrasings");
  if (list.length > 0 && list.length < MIN_PHRASINGS) r.problem(place, `a question needs at least ${MIN_PHRASINGS} phrasings, and it has ${list.length}`);
  const phrasings = list.map((p, i) => readPhrasing(r, place, p, i, slots, formulaFractions, fixedStory)).filter((p) => p !== null);
  r.unique("phrasing id", phrasings.map((p) => p.id), place);
  if (r.problems.length > before || id === null || !solver.ok || typeof unit !== "string" || typeof difficulty !== "number") return null;
  const question: DefinedQuestion = { id, scenarioKind: fields.scenarioKind as string, regions: regions as string[] | null, slots, unit, solver: solver.expr, difficulty, phrasings };
  const problem = solverProblem(question);
  if (problem) r.problem(`${place}, solver`, problem);
  return problem ? null : question;
}
