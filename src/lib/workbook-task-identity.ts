import type { QuestionPackage } from "./question-package";
import { PEOPLE, THINGS } from "./workbook-wording";
import { printedWorkbookQuestion } from "./workbook-maya-operation";
import { canonical } from "./workbook-digest";

const templateFormat = (p: QuestionPackage): string | null =>
  p.ref.source === "workbook" ? /^[^#\s]+#\d+\.\d+:([a-z-]+)$/.exec(p.templateId ?? "")?.[1] ?? null : null;

const STARTS: ReadonlySet<string> = new Set(["Will", "How", "What", "Which", "Is", "Are", "Does", "Do", "Can", "Did", "Then", "The", "A", "An", "Circle", "Colour", "Fill", "Write", "Add", "Start", "Count", "Never", "Sometimes", "Always", "It", "In", "Each", "Find", "Look", "Think",
    "True", "False", "Yes", "No", "Say", "Begin", "Choose", "Explain", "Use", "Order", "Compare", "Show", "Name", "Put", "Make", "Tell",
    "Match", "Round", "Estimate", "Solve", "Who", "Where", "When", "Why", "She", "He", "They", "There", "This", "That", "These", "Those",
    "If", "On", "At", "From", "After", "Before", "Between", "Around", "About", "Ten", "Twenty", "Half", "One", "Two", "Three", "Four", "Five",
    "Six", "Seven", "Eight", "Nine", "Skip", "Sort", "Shade", "Mark", "Measure", "Plot", "Work", "Check", "Copy", "Complete", "Give", "Divide",
    "Multiply", "Subtract", "Simplify", "Convert", "Describe", "Predict", "Continue", "Extend", "Build", "Record", "List", "Fix", "Most", "All",
    "Missing", "Number", "Numbers", "Answer", "Ones", "Tens", "Hundreds", "Thousands", "Pattern", "Rule", "Next", "Last", "First"]);

export function storyFrame(text: string): string {
  text = text.replace(/_{2,}/g, " blank ");
  const incidental = [...PEOPLE, ...THINGS, ...THINGS.map(x => x.replace(/s$/, "")), "dog", "dogs", "cat", "cats", "bird", "birds", "fish", "frogs", "ducks"];
  const starts = STARTS;
  return text.replace(/\b[A-Z][a-z]*\d*[a-z]*\b/g, word => starts.has(word) ? word : "_").toLowerCase().replace(new RegExp(`\\b(?:${incidental.join("|")})\\b`, "g"), "_")
    .replace(/\b[a-z]+\d+[a-z\d]*\b/g, "_")
    .replace(/\b\d+(?= (?:has|needs|wants|finds|gets|puts|sees|shares|fills|packs|drops))\b/g, "_")
    .replace(/\bwill \d+(?= (?:see|hear|find|meet|get|have|ride)\b)/g, "will _")
    .replace(/\b[a-z]+(?= (?:has|needs|wants|finds|gets|puts|sees|shares|fills|packs|drops))\b/g, "_")
    .replace(/\b(?:he|she|him|her|his)\b/g, "_")
    .replace(/-?\d+(?:\.\d+)?/g, "#").replace(/[^a-z#_]+/g, " ").trim();
}

export function wordedTask(p: QuestionPackage): boolean {
  return p.item?.format === "circle" || p.textSource === "ai" && p.item?.format !== "written-reason";
}

export function taskType(p: QuestionPackage): string {
  const template = templateFormat(p);
  if (template) return `template:${template}`;
  const check = p.item?.checks[0];
  if (check?.kind === "sequence") return `sequence:${check.step.type === "number" && check.step.value < 0 ? "back" : "on"}`;
  if (["draw", "colour-or-shade"].includes(p.item?.format ?? "")) return p.item?.figure?.kind === "dots" ? "colour-row" : "fill-frame";
  if (p.item?.format === "circle") return "likelihood";
  if (p.item?.format === "written-reason") return "explain";
  if (p.textSource === "ai" || contextFrame(p.text)) return `story:${p.operation?.kind ?? "explain"}`;
  return `${p.operation?.kind ?? check?.kind ?? p.item?.format}`;
}

export function reasoningSteps(p: QuestionPackage): number {
  return p.operation?.kind === "evaluate" ? p.steps.filter(s => s.kind === "operate").length : p.operation ? 1 : 0;
}


export function taskIdentity(p: QuestionPackage): string {
  p = printedWorkbookQuestion(p);
  const f = p.item?.format;
  const family = f === "spot-the-error" ? "error" : f === "two-ways" ? "two-ways" : f === "written-reason" ? "explain"
    : f === "draw" || f === "colour-or-shade" ? "colour" : contextFrame(p.text) ? "story" : "drill";
  const numbers = printedTaskNumbers(p);
  const words = numbers.length ? null : contextFrame(p.text) ?? p.text.toLowerCase().replace(PLACE, " _ ").replace(/[^a-z0-9_]+/g, " ").trim();
  // External (PostgreSQL jsonb): does not preserve object key order, so canonicalize before hashing.
  return JSON.stringify(canonical(["task", family, numbers, answersOf(p), p.item?.figure ?? null, words]));
}

export function printedForm(p: QuestionPackage): string {
  const context = contextFrame(p.text);
  if (context && p.item?.format !== "written-reason") return `context:${context}`;
  const frame = storyFrame(p.text);
  if (templateFormat(p)) return printedTemplateForm(p);
  if (p.item?.figure) return `picture:${p.item.figure.kind}`;
  const f = p.item?.format;
  if (f === "written-reason") return "explain";
  if (f === "spot-the-error" || (p.item?.checks ?? []).some((c) => c.kind === "yes-no")) return "true-false";
  if (f === "draw" || f === "colour-or-shade") return "colour";
  if (f === "circle") return `context:${frame}`;
  if (f === "two-ways") return "two-ways";
  const check = p.item?.checks[0];
  if (check?.kind === "sequence") return `sequence:${check.step.type === "number" && check.step.value < 0 ? "back" : "on"}`;
  if (p.operation?.kind === "missing-addend" || /\?\s*[+\-−×÷]|[+\-−×÷]\s*\?/.test(p.text)) return "missing";
  if (p.operation) return "bare";
  return check?.kind ?? f ?? "other";
}

function printedTaskNumbers(p: QuestionPackage): number[] {
  const ops = p.operation?.operands as unknown[] | undefined;
  if (ops?.length && ops.every((x) => typeof x === "number" && Number.isFinite(x))) return [...(ops as number[])].sort((a, b) => a - b);
  const terms = (p.item?.checks ?? []).flatMap((c) => (c.kind === "sequence" ? c.terms.flatMap((t) => ("region" in t ? [] : t.type === "number" ? [t.value] : [])) : []));
  const shown = p.text.replace(/(\d)[\u00a0\u202f ](?=\d{3}\b)/g, "$1")
    .replace(/\bwhich number\b:?[^?]*\?/gi, " ?")
    .replace(/:\s*-?\d+(?:\.\d+)?\s+or\s+-?\d+(?:\.\d+)?\s*\?\s*$/, (m, _o: number, all: string) => /\b(?:more|less|bigger|biggest|greater|smaller|smallest|fewer|most|least|larger|largest)\b/i.test(all) ? m : " ?");
  const printed = (shown.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  for (const r of p.item?.regions ?? []) if (r.kind === "choice") for (const c of r.choices) {
    const at = /^-?\d+(?:\.\d+)?$/.test(c.trim()) ? printed.lastIndexOf(Number(c.trim())) : -1;
    if (at >= 0) printed.splice(at, 1);
  }
  return [...printed, ...terms].sort((a, b) => a - b);
}

function answersOf(p: QuestionPackage): string[] {
  return (p.item?.regions ?? []).flatMap((r) => (r.kind === "box" && r.answer ? [r.answer.type === "number" ? String(r.answer.value) : JSON.stringify(r.answer)] : r.kind === "choice" && r.answer ? [r.answer.trim().toLowerCase()] : []));
}

export function largestNumber(p: QuestionPackage): number {
  const printed = (p.text.match(/\d{1,3}(?:[ \u202f\u00a0,]\d{3})+|\d+/g) ?? []).map((x) => Number(x.replace(/\D/g, "")));
  const answers = (p.item?.regions ?? []).flatMap((r) => (r.kind === "box" && r.answer?.type === "number" ? [r.answer.value] : []));
  const top = p.answer?.value?.type === "number" ? [p.answer.value.value] : [];
  return Math.max(0, ...printed, ...answers, ...top);
}

function printedTemplateForm(p: QuestionPackage): string {
  const item = p.item;
  const seq = item?.checks.find((c) => c.kind === "sequence");
  if (seq?.kind === "sequence") return `sequence:${seq.step.type === "number" && seq.step.value < 0 ? "back" : "on"}`;
  if (item?.format === "spot-the-error") return "spot";
  if (item?.format === "two-ways") return "two-ways";
  if (item?.format === "circle") {
    const choices = item.regions.flatMap((r) => (r.kind === "choice" ? r.choices.map((c) => c.toLowerCase()) : []));
    return choices.includes("true") || choices.includes("yes") ? "true-false" : "choice";
  }
  if (/(?:^|[\s(=])\?(?=[\s.,)]|$)/.test(p.text)) return "missing";
  if (/\b(?:bigger|biggest|larger|smaller|greater|less|fewer|more|most|least|order)\b/i.test(p.text)) return "compare";
  return "bare";
}

const PLACE_VALUE = /\b(?:(?:ten|hundred) )?(?:ones|tens|hundreds|thousands|millions)\b|(?<=[#0-9] )(?:(?:ten|hundred) )?(?:one|ten|hundred|thousand|million)\b/g;

export function sentenceFrameOf(p: QuestionPackage): string | null {
  const frame = contextFrame(p.text)?.replace(PLACE_VALUE, "_place");
  return frame && (frame.match(/[a-z]+/g) ?? []).length >= 4 ? frame : null;
}

export function stemOf(p: QuestionPackage): string | null {
  if (contextFrame(p.text)) return null;
  const stem = p.text.toLowerCase().replace(PLACE, " _ ").replace(PLACE_VALUE, "_place").replace(/\d+(?:[.,\u202f\u00a0 ]\d+)*/g, "#").replace(/[^a-z#_]+/g, " ").trim();
  return (stem.match(/[a-z]+/g) ?? []).length >= 4 ? stem : null;
}

const PLACE = /\b(?:at|in|to|on|near) (?:the |a )?(?:zoo|school|pool|beach|farm|library|park|camp|store|rink|fair|museum|market|gym|cafe|lake|garden|playground|field|arena|mall|shop|bakery|class|classroom|home|party|game|show|cabin|ferry|bus|train|track)\b/g;

const CONTEXT_WORDS = new Set([...THINGS, ...THINGS.map(x => x.replace(/s$/, "")), "dog", "dogs", "cat", "cats", "bird", "birds", "fish", "frogs", "ducks",
  "school", "shop", "store", "farm", "class", "team", "club", "library", "bakery", "pencils", "people", "eggs", "seats"]);

export function contextFrame(text: string): string | null {
  const blanked = text.replace(/_{2,}/g, " blank ");
  let named = false;
  const framed = blanked.replace(/\b[A-Z][A-Za-z0-9]*\b/g, w => (STARTS.has(w) || w.length === 1 ? w : (named = true, "_")));
  const words = blanked.toLowerCase().match(/[a-z]+/g) ?? [];
  if (!named && !words.some(w => CONTEXT_WORDS.has(w))) return null;
  return framed
    .toLowerCase().replace(/-?\d+(?:\.\d+)?/g, "#").replace(/\b(?:he|she|him|her|his|hers|they|them|their)\b/g, "_")
    .replace(PLACE, "at _")
    .replace(/[^a-z#_ ]+/g, " ").replace(/\s+/g, " ").trim();
}

export function storyKind(text: string): "compare" | "take-away" | "part-whole" | "groups" | "join" | null {
  const t = text.toLowerCase();
  if (/\bwants?\b|\bneeds?\b|how many more\b|how many fewer\b|\bmore than\b|\bfewer than\b|\bdifference\b/.test(t)) return "compare";
  if (/\beats?\b|\bgives?\b.*\baway\b|\bleft\b|\btakes? out\b|\bloses?\b|\bspends?\b|\buses?\b/.test(t)) return "take-away";
  if (/\bthe rest\b|\bare not in\b|\bare in an? \w+\b/.test(t)) return "part-whole";
  if (/\beach\b|\bpacks? of\b|\bper\b|\bshares?\b|\bequally\b|\bboxes with\b|\bcarries\b/.test(t)) return "groups";
  if (/\bgets?\b|\bfinds?\b|\bmore\b|\bin all\b|\baltogether\b|\btogether\b|\bboth days\b|\bon monday\b/.test(t)) return "join";
  return null;
}


const CARD_WORDS: ReadonlySet<string> = new Set(["more", "less", "fewer", "of", "and", "or", "in", "on", "to", "is", "are", "make", "makes", "times", "each", "away", "left", "all", "as", "a", "the", "comes", "come", "than", "by", "with", "for", "from", "at", "then", "now", "this", "that", "it", "write", "what", "how", "which"]);
export function cardFrame(p: QuestionPackage): string | null {
  const base = storyFrame(p.text.replace(PLACE, " _ ")).replace(PLACE_VALUE, "_place");
  const counted = new Set([...base.matchAll(/# ([a-z]+)(?: ([a-z]+))?/g)].flatMap((m) => CARD_WORDS.has(m[1]) ? [] : m[2] && !CARD_WORDS.has(m[2]) ? [m[1], m[2]] : [m[1]]));
  const frame = (counted.size ? base.replace(new RegExp(`\\b(?:${[...counted].join("|")})\\b`, "g"), "_") : base).replace(/\s+/g, " ").trim();
  return (frame.match(/[a-z]+/g) ?? []).length >= 4 ? frame : null;
}

export interface CardFrameUse { day: number | null; challenge: boolean; numbers: string }

export const cardNumbers = (p: QuestionPackage): string => (p.text.replace(/(\d)[\u00a0\u202f ](?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map(Number).sort((a, b) => a - b).join(",");

export function cardFrameProblem(uses: readonly CardFrameUse[], use: CardFrameUse): string | null {
  if (uses.length >= 2) return "its frame is already printed twice in the book";
  if (uses.some((u) => u.numbers === use.numbers)) return "its frame is printed again with the same numbers";
  if (use.day !== null && uses.some((u) => u.day !== null && Math.abs(u.day - use.day!) <= 1 && (u.challenge && use.challenge || u.day === use.day))) return "its frame is on the Challenge of the day before or after";
  return null;
}

export function operationStory(p: QuestionPackage, templateAnswer?: string | null): boolean {
  if (templateAnswer) return (/[+\-*]/.test(templateAnswer) || /\/\/\s*[a-z_]/i.test(templateAnswer)) && !/%|'|"|\/\/\s*10+\b/.test(templateAnswer);
  return ["add", "subtract", "multiply", "divide", "missing-addend", "evaluate"].includes(p.operation?.kind ?? "");
}

