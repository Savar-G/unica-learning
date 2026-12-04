// The placement ladder of a level (UNI-312): its 3 groups of topics in a row, each ending at its key topic, and each
// topic's builds-on links to topics earlier in the ladder. A draft holds them as `level.groups` and `topics[].buildsOn`;
// the working copy keeps them in `bank_levels.config.ladder`, so an import sets them as it sets the draft's id and format.
// The freeze refuses a level that breaks a rule, with a sentence for each problem; bank_freeze_level (migration
// 20261203120000_bank_freeze_ladder) checks the same rules again, with the words of ladderStoreProblem. The test rows of
// each topic (`topics[].test`, UNI-313) travel the same way, in `config.ladder.test`; test-topics.ts holds their rules.
import type { Json } from "@/lib/database";
import { comesBefore, topicCodeParts } from "./level-names";
import type { JsonObject, LevelRow } from "./types";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);

/** A level has exactly 3 groups, each of 6 to 8 topics in a row, and a topic builds on at most 2 others. */
export const LADDER_RULES = { groups: 3, groupTopics: { min: 6, max: 8 }, mostLinks: 2 } as const;

/** `config.ladder` of a level row: the draft's groups, and the builds-on links and test rows of each topic by topic id. */
export interface LevelLadder { groups?: Json[]; buildsOn?: { [topicId: string]: Json[] }; test?: { [topicId: string]: Json[] } }

/** Each topic's list in the field `name`, by topic id, for the topics that have one. */
const byTopic = (draft: Rec, name: string): [string, Json[]][] =>
  recs(draft.topics).filter((topic) => Array.isArray(topic[name])).map((topic) => [String(topic.id), topic[name] as Json[]]);

/** The ladder that a draft holds, for `config.ladder`. A draft without groups or links gives an empty ladder. */
export function ladderOfDraft(draft: Rec): JsonObject {
  const level = draft.level as Rec;
  const [links, test] = [byTopic(draft, "buildsOn"), byTopic(draft, "test")];
  const ladder: LevelLadder = {
    ...(Array.isArray(level.groups) ? { groups: level.groups as Json[] } : {}),
    ...(links.length > 0 ? { buildsOn: Object.fromEntries(links) } : {}),
    ...(test.length > 0 ? { test: Object.fromEntries(test) } : {}),
  };
  return ladder as JsonObject;
}

const ladderOf = (level: LevelRow): Rec => (isRec(level.config.ladder) ? level.config.ladder : {});

/** The `groups` field of the draft's level, when the level has groups. */
export function groupsField(level: LevelRow): { groups?: Json[] } {
  const { groups } = ladderOf(level);
  return Array.isArray(groups) ? { groups: groups as Json[] } : {};
}

const topicList = (level: LevelRow, name: string, topicId: string): Json[] | undefined => {
  const lists = ladderOf(level)[name];
  const list = isRec(lists) && Object.hasOwn(lists, topicId) ? lists[topicId] : undefined;
  return Array.isArray(list) ? (list as Json[]) : undefined;
};

/** The `buildsOn` and `test` fields of a topic of the draft, when the topic has links and test rows. */
export function linksField(level: LevelRow, topicId: string): { buildsOn?: Json[]; test?: Json[] } {
  const [buildsOn, test] = [topicList(level, "buildsOn", topicId), topicList(level, "test", topicId)];
  return { ...(buildsOn ? { buildsOn } : {}), ...(test ? { test } : {}) };
}

/** The key topics of the groups, or null for a level with no list of groups. A group that is not `{ keyTopic: n }` gives NaN. */
function keyTopicsOf(level: Rec): number[] | null {
  if (!Array.isArray(level.groups)) return null;
  return level.groups.map((group) => (isRec(group) && Number.isSafeInteger(group.keyTopic) ? Number(group.keyTopic) : Number.NaN));
}

/** The number of topics in each group: from the topic after the key topic of the group before, to its own key topic. */
const groupSizes = (keys: readonly number[]): number[] => keys.map((key, i) => key - (keys[i - 1] ?? 0));
const goodSize = (size: number): boolean => size >= LADDER_RULES.groupTopics.min && size <= LADDER_RULES.groupTopics.max;

/**
 * Why a builds-on link of topic `number` of level `levelName` does not point to a topic earlier in the ladder, or null. A
 * link into another frozen level (`frozen`, by name) goes by the places on the ladder instead (links-from-above.ts).
 */
function wrongWay(link: unknown, levelName: string, number: number, frozen: ReadonlySet<string>): string | null {
  const on = topicCodeParts(link);
  if (!on) return "which is not a topic code, such as 2-18 or Calc 1-4";
  if (on.levelName === levelName && on.topic === number) return "which is the topic itself";
  if (on.levelName !== levelName && frozen.has(on.levelName)) return null;
  return comesBefore(on, levelName, number) ? null : "which comes later in the ladder: a topic builds only on topics before it";
}

const linksOf = (topic: Rec): unknown[] => (Array.isArray(topic.buildsOn) ? topic.buildsOn : []);
const groupCount = (n: number) => (n === 1 ? "1 group" : `${n} groups`);

/**
 * Every problem of the ladder of a draft whose topic codes are display codes (withDisplayCodes), in plain words: a level
 * without exactly 3 groups, a group outside 6 to 8 topics or a last group that does not end at the last topic, a topic with
 * more than 2 builds-on links, and a link that points to the topic itself or up the ladder.
 */
export function ladderProblems(draft: Rec, frozen: ReadonlySet<string> = new Set()): string[] {
  const level = draft.level as Rec;
  const topics = recs(draft.topics);
  const keys = keyTopicsOf(level);
  const problems: string[] = [];
  if (keys === null) problems.push("The level has no groups: give it 3 groups of 6 to 8 topics in a row, each ending at its key topic.");
  else if (keys.length !== LADDER_RULES.groups) problems.push(`The level has ${groupCount(keys.length)}, and a level has exactly 3 groups of 6 to 8 topics in a row.`);
  else {
    groupSizes(keys).forEach((size, i) => {
      // A group with no key topic is told once; the size of the group after it is not known.
      if (Number.isNaN(keys[i])) problems.push(`Group ${i + 1} has no key topic: give it the number of its last topic, such as { "keyTopic": 7 }.`);
      else if (!Number.isNaN(size) && !goodSize(size)) problems.push(`Group ${i + 1} ends at topic ${keys[i]} and holds ${size} topics, and a group holds 6 to 8 topics in a row.`);
    });
    const last = keys[keys.length - 1];
    if (last !== topics.length) problems.push(`The last group ends at topic ${last}, and it must end at topic ${topics.length}, the last topic of the level.`);
  }
  topics.forEach((topic, i) => {
    const links = linksOf(topic);
    if (links.length > LADDER_RULES.mostLinks) problems.push(`Topic ${String(topic.code)} has ${links.length} builds-on links, and a topic has at most 2.`);
    for (const link of links) {
      const why = wrongWay(link, String(level.name), i + 1, frozen);
      if (why) problems.push(`Topic ${String(topic.code)} builds on ${JSON.stringify(link)}, ${why}.`);
    }
  });
  return problems;
}

/**
 * The refusal of a snapshot write whose ladder breaks a rule, in the words of bank_freeze_level, or null. The write checks
 * a level's groups only when it has a list of them: a level without groups is refused by freezeLevel, before any write.
 */
export function ladderStoreProblem(levelId: string, snapshot: Rec, frozen: ReadonlySet<string> = new Set()): string | null {
  const level = isRec(snapshot.level) ? snapshot.level : {};
  const topics = recs(snapshot.topics);
  const keys = keyTopicsOf(level);
  if (keys !== null && keys.length !== LADDER_RULES.groups) return `bank level ${levelId}: it must have exactly 3 groups`;
  if (keys !== null && (!groupSizes(keys).every(goodSize) || keys[keys.length - 1] !== topics.length)) {
    return `bank level ${levelId}: each group must hold 6 to 8 topics in a row, and the last group must end at the last topic`;
  }
  const crowded = topics.filter((topic) => linksOf(topic).length > LADDER_RULES.mostLinks).map((topic) => String(topic.code));
  if (crowded.length > 0) return `bank level ${levelId}: these topics have more than 2 builds-on links: ${crowded.join(", ")}`;
  const wrong = topics.flatMap((topic, i) => linksOf(topic).filter((link) => wrongWay(link, String(level.name), i + 1, frozen)).map((link) => `${String(topic.code)} -> ${String(link)}`));
  if (wrong.length > 0) return `bank level ${levelId}: these builds-on links do not point to an earlier topic: ${wrong.join(", ")}`;
  return null;
}
