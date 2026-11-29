import { checkAllowedKeys, isPlainObject } from "@/lib/reference-record/validate-parts";
import { topicCode } from "./topic-map";
import {
  LINE_KINDS,
  LINE_ROLES,
  LINES_PER_LEVEL,
  PAGES_PER_TOPIC,
  SHEETS_PER_TOPIC,
  SIDES,
  TOPICS_PER_LEVEL,
  type Ladder,
  type LadderLine,
  type Side,
  type TopicMap,
  type TopicMapEntry,
} from "./types";

const MAX_TEXT = 600;
// The last sheets of a topic are its word sheets: sheet 10, or sheets 9 and 10.
const LAST_SHEET = SHEETS_PER_TOPIC;
const FIRST_POSSIBLE_WORD_SHEET = SHEETS_PER_TOPIC - 1;

export function unicaPageOf(topic: number, sheet: number, side: Side): number {
  return (topic - 1) * PAGES_PER_TOPIC + (sheet - 1) * 2 + (side === "a" ? 1 : 2);
}

// The reference page at the same place of the topic: sheet 1 of the topic is its first reference sheet.
export function referenceRefOf(map: TopicMap, entry: TopicMapEntry, sheet: number, side: Side): string {
  return `${map.source}:${map.level}:${entry.referenceSheets[0] + sheet - 1}${side}`;
}

const LINE_KEYS = [
  "topic", "code", "sheet", "side", "unicaPage", "role", "step", "kind", "cites", "sameTopicOnly", "reason",
  "hasExample", "dropsScaffold", "reviewPosition",
];
const BACK_ONLY = ["hasExample", "dropsScaffold", "reviewPosition"] as const;

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "" && value.length <= MAX_TEXT && !/[\p{C}\p{Zl}\p{Zp}]/u.test(value);
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T => (list as readonly unknown[]).includes(value);

// Matches an un-negated pattern: skips a match when immediately preceded by a negation word in the same clause.
function matchesUnnegated(text: string, pattern: RegExp): boolean {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  for (const match of text.matchAll(re)) {
    const start = match.index ?? 0;
    const prefix = text.slice(Math.max(0, start - 28), start);
    if (/(?:^|[\s,.;:(])(?:no|not|without|never|avoid|drop(?:s|ping)?|remove(?:s|ing)?|skip(?:s|ping)?|omit(?:s|ting)?)\s+(?:\w+\s+){0,2}$/i.test(prefix)) {
      continue;
    }
    return true;
  }
  return false;
}

const CROSS_TOPIC_RE = /\b(?:another|different|other|earlier|previous|mixed)\s+topics?\b|\bcross-topic\b|\bfrom\s+topic\s+\d/i;
const WORKED_EXAMPLE_RE = /\b(?:worked\s+example|show(?:s|ing)?\s+(?:an?|the)\s+example|give(?:s|ing)?\s+(?:an?|the)\s+example|include(?:s|ing)?\s+(?:an?|the)\s+example|with\s+(?:an?|the)\s+(?:worked\s+)?example|add(?:s|ing)?\s+(?:an?|the)\s+example)\b/i;
const BOTTOM_REVIEW_RE = /\breview\b[^.]*(?<!\b(?:never|not)\s)\b(?:at\s+the\s+bottom|at\s+the\s+end|in\s+the\s+second\s+half|last)\b|(?<!\b(?:never|not)\s)\b(?:at\s+the\s+bottom|at\s+the\s+end|in\s+the\s+second\s+half)\b[^.]*\breview\b/i;
const ADD_SCAFFOLD_RE = /\b(?:add|keep|give|show|include)\s+(?:the\s+)?(?:opening\s+)?(?:guides?|scaffolds?|answer\s+boxes|equation\s+frames?)\b/i;
const EASIER_SIDE_RE = /\b(?:easier\s+than\s+(?:its\s+)?front|easier\s+than\s+(?:sheet\s+)?\d+a|make\s+(?:the\s+)?(?:side|page)\s+easier|only\s+easier|drop(?:s|ping)?\s+to\s+easier|easier\s+problem(?:s)?\b(?![^.]*\b(?:first|at\s+the\s+top|then|before|after)\b))/i;

// Checks that the human-readable instructions agree with the structured page rules.
function proseProblems(line: LadderLine, photographed: boolean, fail: (message: string) => void): void {
  if (matchesUnnegated(line.step, CROSS_TOPIC_RE)) {
    fail("step text calls for another topic, which contradicts sameTopicOnly: true");
  }
  if (line.side === "b" && !photographed) {
    if (matchesUnnegated(line.step, WORKED_EXAMPLE_RE)) {
      fail("step text calls for a worked example, which contradicts hasExample: false");
    }
    if (matchesUnnegated(line.step, BOTTOM_REVIEW_RE) || matchesUnnegated(line.reason, BOTTOM_REVIEW_RE)) {
      fail('text places review at the bottom or end, which contradicts reviewPosition: "top_of_page"');
    }
    if (matchesUnnegated(line.step, ADD_SCAFFOLD_RE)) {
      fail("step text adds or keeps scaffolding, which contradicts dropsScaffold: true");
    }
    if (matchesUnnegated(line.step, EASIER_SIDE_RE)) {
      fail("step text makes the back side easier instead of placing brief review first and continuing the front");
    }
  }
}

// The form of one line. Rules that need the topic map come after.
function shapeProblems(value: unknown, at: string): string[] {
  if (!isPlainObject(value)) return [`${at}: must be a ladder line`];
  const errors: Array<{ path: string; message: string }> = [];
  checkAllowedKeys(value, LINE_KEYS, at, errors);
  const out = errors.map((e) => `${e.path}: ${e.message}`);
  const need = (ok: boolean, message: string): void => void (ok || out.push(`${at}: ${message}`));
  need(Number.isSafeInteger(value.topic), "topic must be a whole number");
  need(Number.isSafeInteger(value.sheet) && (value.sheet as number) >= 1 && (value.sheet as number) <= SHEETS_PER_TOPIC, `sheet must be 1 to ${SHEETS_PER_TOPIC}`);
  need(oneOf(SIDES, value.side), 'side must be "a" or "b"');
  need(Number.isSafeInteger(value.unicaPage), "unicaPage must be a whole number");
  need(typeof value.code === "string", "code must be a text");
  need(oneOf(LINE_ROLES, value.role), `role must be one of ${LINE_ROLES.join(", ")}`);
  need(oneOf(LINE_KINDS, value.kind), `kind must be one of ${LINE_KINDS.join(", ")}`);
  need(isText(value.step), `step must be one line of 1 to ${MAX_TEXT} characters: the teaching step of this side`);
  need(isText(value.reason), `reason must be one line of 1 to ${MAX_TEXT} characters: the evidence, or why Unica chose this`);
  need(Array.isArray(value.cites) && value.cites.every((c) => typeof c === "string"), "cites must be a list of source_refs");
  need(typeof value.sameTopicOnly === "boolean", "sameTopicOnly must be true or false");
  need(!("hasExample" in value) || value.hasExample === false, "hasExample must be false, or left out");
  need(!("dropsScaffold" in value) || value.dropsScaffold === true, "dropsScaffold must be true, or left out");
  need(!("reviewPosition" in value) || value.reviewPosition === "top_of_page", 'reviewPosition must be "top_of_page": review questions go at the top of the second page, never at the end');
  return out;
}

function lineProblems(line: LadderLine, at: string, map: TopicMap, entry: TopicMapEntry): string[] {
  const out: string[] = [];
  const fail = (message: string): void => void out.push(`${at} (${entry.code} sheet ${line.sheet}${line.side}): ${message}`);
  if (line.code !== topicCode(map, line.topic)) fail(`the code must be ${topicCode(map, line.topic)}`);
  const page = unicaPageOf(line.topic, line.sheet, line.side);
  if (line.unicaPage !== page) fail(`the Unica page must be ${page}, not ${line.unicaPage}`);
  if (line.sheet === 1 && line.side === "a" && line.role !== "example") fail('the first side of a topic must be its example: role "example"');
  if (line.role === "word" && line.sheet < FIRST_POSSIBLE_WORD_SHEET) fail(`only sheet ${FIRST_POSSIBLE_WORD_SHEET} or ${LAST_SHEET} may be a word sheet`);
  if (line.sheet === LAST_SHEET && line.role !== "word") fail(`sheet ${LAST_SHEET} must be a word sheet: role "word"`);
  if (line.role === "word" && line.kind !== "own") fail('a reserved word side is a Unica choice: kind must be "own" (a photographed word page may still be cited in cites)');
  if (!line.sameTopicOnly) {
    fail(line.role === "word" ? "a word sheet uses only the skills of its own topic: sameTopicOnly must be true" : "every side uses only its own topic: sameTopicOnly must be true");
  }
  if (new Set(line.cites).size !== line.cites.length) fail("a page is cited twice");
  for (const ref of line.cites) {
    if (entry.photographed.includes(ref)) continue;
    if (entry.notVerified.includes(ref)) fail(`${ref} is machine_read, so it is not verified. Check it first, or cite another page`);
    else if (map.topics.some((t) => t.photographed.includes(ref))) fail(`${ref} is a page of another topic: cite only photographed pages of ${entry.code}`);
    else fail(`${ref} is not a photographed page of ${entry.code}: a line cites only verified photographed pages of its own topic`);
  }
  if ((line.kind === "observed" || line.kind === "interpolated") && line.cites.length === 0) {
    fail(`an ${line.kind} line must cite at least one verified photographed page of ${entry.code}`);
  }
  const photographed = entry.photographed.includes(referenceRefOf(map, entry, line.sheet, line.side));
  if (line.side === "a") {
    for (const field of BACK_ONLY) if (field in line) fail(`${field} is only for a back side`);
  } else if (!photographed) {
    if (line.kind !== "own") fail('a back side with no photo is a Unica choice: kind "own"');
    if (line.role === "example" || line.hasExample !== false) fail("a back side with no photo has no example: hasExample must be false");
    if (line.dropsScaffold !== true) fail("a back side never gets easier than its front: dropsScaffold must be true");
    if (line.reviewPosition !== "top_of_page") fail('the review questions of this topic go at the top of the back side: reviewPosition must be "top_of_page"');
  }
  proseProblems(line, photographed, fail);
  return out;
}

export type LadderCheck = { ok: true; ladder: Ladder } | { ok: false; problems: string[] };

// Every rule of the ladders of one level: twenty topics, ten sheets each, a front and a back of each sheet.
export function checkLadder(value: unknown, map: TopicMap): LadderCheck {
  if (!isPlainObject(value) || value.kind !== "level_ladder") return { ok: false, problems: ['the ladder file must be an object with kind "level_ladder"'] };
  const problems: string[] = [];
  for (const field of ["source", "level", "unicaLevel"] as const) {
    if (value[field] !== map[field]) problems.push(`${field} must be "${map[field]}", as in the topic map`);
  }
  if (!Array.isArray(value.lines)) return { ok: false, problems: [...problems, "lines must be a list"] };
  const lines = value.lines as unknown[];
  const seen = new Map<string, number>();
  lines.forEach((raw, i) => {
    const at = `lines[${i}]`;
    const shape = shapeProblems(raw, at);
    if (shape.length > 0) return void problems.push(...shape);
    const line = raw as LadderLine;
    const entry = map.topics.find((t) => t.topic === line.topic);
    if (!entry) return void problems.push(`${at}: topic ${line.topic} is not in the topic map`);
    const place = `${line.topic}:${line.sheet}${line.side}`;
    if (seen.has(place)) problems.push(`${at}: ${entry.code} sheet ${line.sheet}${line.side} is also lines[${seen.get(place)}]`);
    else seen.set(place, i);
    problems.push(...lineProblems(line, at, map, entry));
  });
  for (const entry of map.topics) {
    for (let sheet = 1; sheet <= SHEETS_PER_TOPIC; sheet += 1) {
      for (const side of SIDES) if (!seen.has(`${entry.topic}:${sheet}${side}`)) problems.push(`${entry.code} sheet ${sheet}${side} has no line`);
    }
    const nine = lines.filter((l): l is LadderLine => isPlainObject(l) && l.topic === entry.topic && l.sheet === FIRST_POSSIBLE_WORD_SHEET);
    if (new Set(nine.map((l) => l.role === "word")).size > 1) problems.push(`${entry.code} sheet ${FIRST_POSSIBLE_WORD_SHEET}: both sides are word sides, or neither is`);
  }
  if (lines.length !== LINES_PER_LEVEL) problems.push(`the ladder has ${lines.length} lines, and ${TOPICS_PER_LEVEL} topics need ${LINES_PER_LEVEL}`);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, ladder: value as unknown as Ladder };
}
