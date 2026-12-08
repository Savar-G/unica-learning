// The real ladder's structure for the launch bars (UNI-331, A26), and nothing else. real-ladder.json is public: it is
// in the repo, so it holds only what the placement engine's search depends on. For each frozen level from 1 to 12: its
// name, the content hash of the snapshot it came from, its groups (the number of each group's key topic) and its topics
// in teaching order, each as { code, tested, buildsOn }. No title, test row, question, answer, limit, sheet, note or
// source can be in it: every object is checked key by key, every string against a strict pattern, so the check refuses
// any other field and any free text. `npm run assessment:bars:export` writes the file from the frozen bank
// (scripts/assessment-bars-export-ladder.ts); the simulation (sim-ladder.ts) overlays these levels on the invented one.
import { DEFAULT_PLACEMENT_RULES, type Ladder } from "@/lib/assessment-v2";
import { findUnknownKeysDeep } from "@/lib/input-validation";
import committed from "./real-ladder.json";

/** The simulation ladder's levels: "1" to "12". */
export const SIM_LEVELS = 12;
export const MANIFEST_VERSION = 1;
/** A topic builds on at most this many earlier topics (the engine's rule). */
const MOST_LINKS = 2;
/** More topics than any level has: a bound, so the file stays small and a mistake shows. */
const MOST_TOPICS = 60;

export interface RealTopic {
  /** The topic code, "<level>-<n>" with n its number in the level from 1, such as "3-7". */
  code: string;
  tested: boolean;
  /** Codes of up to two earlier topics of the frozen ladder. */
  buildsOn: string[];
}

export interface RealGroup {
  /** The number (from 1) of the group's last topic, its key topic. */
  keyTopic: number;
}

export interface RealLevel {
  name: string;
  /** The content hash of the frozen snapshot read for the level (hex). Metadata only. */
  snapshotHash?: string;
  groups: RealGroup[];
  topics: RealTopic[];
}

export interface RealLadder {
  version: typeof MANIFEST_VERSION;
  /** Lowest first; any of Levels 1 to 12, each at most once. */
  levels: RealLevel[];
}

/** The only keys the manifest may hold, at every depth (input-validation's shape). */
const MANIFEST_SHAPE = { version: true, levels: true } as const;
const LEVEL_SHAPE = { name: true, snapshotHash: true, groups: true, topics: true } as const;
const GROUP_SHAPE = { keyTopic: true } as const;
const TOPIC_SHAPE = { code: true, tested: true, buildsOn: true } as const;

/**
 * Fields of a bank snapshot that are private (sheet and test content, titles, sources). The manifest refuses every key
 * outside its shape; these get a sentence that says why.
 */
export const PRIVATE_FIELDS: readonly string[] = [
  "title", "test", "tests", "sheets", "sheet", "basis", "notes", "note", "source", "reference", "references", "questions", "question",
  "prompt", "prompts", "answer", "answers", "boxes", "limits", "rows", "stem", "stems", "entries", "scenarios", "regionPacks", "front", "back",
];

const LEVEL_NAME = /^(?:[1-9]|1[0-2])$/;
const TOPIC_CODE = /^((?:[1-9]|1[0-2]))-([1-9]\d?)$/;
const HASH = /^[0-9a-f]{16,128}$/;

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

function unknownKeys(value: Rec, shape: Record<string, true>, at: string): string[] {
  return findUnknownKeysDeep(value, shape).map((key) => PRIVATE_FIELDS.includes(key)
    ? `${at}.${key} is private bank content: the manifest holds only groups, codes, tested flags and builds-on links.`
    : `${at}.${key} is not a manifest field.`);
}

/** The level and topic number of a code such as "3-7", or null. */
export function codeParts(code: unknown): { level: number; topic: number } | null {
  const match = typeof code === "string" ? TOPIC_CODE.exec(code) : null;
  return match ? { level: Number(match[1]), topic: Number(match[2]) } : null;
}

function levelProblems(level: unknown, i: number): string[] {
  const at = `levels[${i}]`;
  if (!isRec(level)) return [`${at} is not an object.`];
  const problems = unknownKeys(level, LEVEL_SHAPE, at);
  const name = level.name;
  if (typeof name !== "string" || !LEVEL_NAME.test(name)) problems.push(`${at}.name must be a level from "1" to "12".`);
  if (level.snapshotHash !== undefined && (typeof level.snapshotHash !== "string" || !HASH.test(level.snapshotHash))) {
    problems.push(`${at}.snapshotHash must be a lowercase hex hash.`);
  }
  const topics = Array.isArray(level.topics) ? level.topics : null;
  if (!topics || topics.length === 0 || topics.length > MOST_TOPICS) problems.push(`${at}.topics must list 1 to ${MOST_TOPICS} topics.`);
  const groups = Array.isArray(level.groups) ? level.groups : null;
  const keys = DEFAULT_PLACEMENT_RULES.probeKeyTopics;
  if (!groups || groups.length !== keys) problems.push(`${at}.groups must list ${keys} groups.`);
  const keyTopics: number[] = [];
  for (const [g, group] of (groups ?? []).entries()) {
    const gAt = `${at}.groups[${g}]`;
    if (!isRec(group)) { problems.push(`${gAt} is not an object.`); continue; }
    problems.push(...unknownKeys(group, GROUP_SHAPE, gAt));
    const key = group.keyTopic;
    if (!Number.isSafeInteger(key) || (key as number) <= (keyTopics.at(-1) ?? 0)) problems.push(`${gAt}.keyTopic must be a whole number above the group before's.`);
    else keyTopics.push(key as number);
  }
  if (topics && groups && keyTopics.length === groups.length && keyTopics.at(-1) !== topics.length) {
    problems.push(`${at}: the last group must end at the last topic (${topics.length}).`);
  }
  for (const [t, topic] of (topics ?? []).entries()) {
    const tAt = `${at}.topics[${t}]`;
    if (!isRec(topic)) { problems.push(`${tAt} is not an object.`); continue; }
    problems.push(...unknownKeys(topic, TOPIC_SHAPE, tAt));
    if (topic.code !== `${String(name)}-${t + 1}`) problems.push(`${tAt}.code must be "${String(name)}-${t + 1}".`);
    if (typeof topic.tested !== "boolean") problems.push(`${tAt}.tested must be true or false.`);
    else if (!topic.tested && keyTopics.includes(t + 1)) problems.push(`${tAt} is a key topic and must be tested.`);
    const links = topic.buildsOn;
    if (!Array.isArray(links) || links.length > MOST_LINKS || new Set(links).size !== links.length) {
      problems.push(`${tAt}.buildsOn must list at most ${MOST_LINKS} different topic codes.`);
      continue;
    }
    for (const link of links) {
      const parts = codeParts(link);
      const self = Number(name);
      if (!parts) problems.push(`${tAt}.buildsOn has ${JSON.stringify(String(link).slice(0, 12))}, which is not a topic code.`);
      else if (parts.level > self || (parts.level === self && parts.topic >= t + 1)) problems.push(`${tAt} builds on ${String(link)}, which is not below it.`);
    }
  }
  return problems;
}

/**
 * Every reason `value` is not a manifest: a key outside the shape at any depth (named as private when it is a bank
 * content field), a string that is not a level name, topic code or hex hash, levels out of order or twice, groups that
 * do not end at the last topic, an untested key topic, or a builds-on link that is not to a tested topic below it.
 */
export function realLadderProblems(value: unknown): string[] {
  if (!isRec(value)) return ["The manifest is not an object."];
  const problems = unknownKeys(value, MANIFEST_SHAPE, "manifest");
  if (value.version !== MANIFEST_VERSION) problems.push(`manifest.version must be ${MANIFEST_VERSION}.`);
  if (!Array.isArray(value.levels) || value.levels.length > SIM_LEVELS) return [...problems, `manifest.levels must list at most ${SIM_LEVELS} levels.`];
  const levels = value.levels as unknown[];
  levels.forEach((level, i) => problems.push(...levelProblems(level, i)));
  if (problems.length > 0) return problems;
  const valid = levels as RealLevel[];
  const numbers = valid.map((level) => Number(level.name));
  if (numbers.some((n, i) => i > 0 && n <= numbers[i - 1])) problems.push("manifest.levels must run lowest first, each level once.");
  const tested = new Map(valid.flatMap((level) => level.topics.map((topic) => [topic.code, topic.tested] as const)));
  for (const level of valid) {
    for (const topic of level.topics) {
      for (const link of topic.buildsOn) {
        const onLadder = numbers.includes(codeParts(link)!.level);
        if (onLadder && tested.get(link) === undefined) problems.push(`Topic ${topic.code} builds on ${link}, which its level does not have.`);
        else if (onLadder && tested.get(link) === false) problems.push(`Topic ${topic.code} builds on ${link}, which is not tested.`);
      }
    }
  }
  return problems;
}

/** The manifest, or a throw with every problem. */
export function parseRealLadder(value: unknown): RealLadder {
  const problems = realLadderProblems(value);
  if (problems.length > 0) throw new Error(`The real ladder manifest is not valid:\n${problems.join("\n")}`);
  return value as RealLadder;
}

const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isRec(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
};

/** The file's text: checked, keys sorted at every depth, two-space indent, one LF at the end. */
export function serializeRealLadder(manifest: RealLadder): string {
  return `${JSON.stringify(sortKeys(parseRealLadder(manifest)), null, 2)}\n`;
}

/** The levels of a frozen ladder (readLadder) that the simulation uses, by level name. */
export interface LadderPin { levelId: string; contentHash: string }

/**
 * The public structure of a frozen ladder (readLadder's ladder and versions): its levels named 1 to 12, lowest first,
 * each with its groups (key topic numbers), and its topics' codes, tested flags and builds-on links to topics of those
 * levels. Titles, questions and every other field of the ladder are left out. Throws when the result is not a valid
 * manifest (for example, a level whose topic codes are not "<level>-<n>").
 */
export function extractLadderStructure(ladder: Ladder, versions: readonly LadderPin[] = []): RealLadder {
  const hashOf = new Map(versions.map((pin) => [pin.levelId, pin.contentHash]));
  const kept = ladder.filter((level) => LEVEL_NAME.test(level.name)).sort((a, b) => Number(a.name) - Number(b.name));
  const names = new Set(kept.map((level) => level.name));
  const levels = kept.map((level): RealLevel => {
    const groups: RealGroup[] = [];
    const topics: RealTopic[] = [];
    for (const group of level.groups) {
      for (const topic of group.topics) {
        const buildsOn = topic.buildsOn.filter((link) => names.has(String(codeParts(link)?.level)));
        topics.push({ code: topic.id, tested: topic.tested, buildsOn: [...buildsOn] });
      }
      groups.push({ keyTopic: topics.length });
    }
    const hash = hashOf.get(level.id);
    return { name: level.name, ...(hash ? { snapshotHash: hash } : {}), groups, topics };
  });
  return parseRealLadder({ version: MANIFEST_VERSION, levels });
}

/** The committed manifest (real-ladder.json), checked when the module loads. */
export const REAL_LADDER: RealLadder = parseRealLadder(committed);
