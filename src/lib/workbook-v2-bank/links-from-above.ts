// The one direction rule of builds-on links between two frozen levels, read from both ends: a link `source -> target`
// between two frozen levels that are not retired needs position(target) < position(source) on the ladder (never the
// level names), and a tested topic `target` in the target level's latest snapshot. freezeLevel, the memory store and
// bank_freeze_level (20261204001500_bank_freeze_hardening_v4) give the same answer for the links of other frozen levels
// into the level (linksFromAbove: by its name now and the name of its latest snapshot) and for the level's own links into
// other frozen levels (linksIntoFrozen: by their name now and the name of their latest snapshot). A link into a level with
// no frozen snapshot keeps the order of level names (ladder.ts).
import { topicCodeParts } from "./level-names";

type Rec = Record<string, unknown>;

/** Another frozen level: its name, the names a link may use for it, its place on the ladder and its latest topics. */
export interface FrozenOther { levelName: string; names: readonly string[]; position: number; topics: readonly Rec[] }

/** A link that breaks the rule: from a level not above its target, or to a topic missing or untested. */
export interface BrokenLink { levelName: string; code: string; link: string; why: "order" | "missing" | "untested" }

const linksOf = (topic: Rec): string[] => (Array.isArray(topic.buildsOn) ? topic.buildsOn.filter((link): link is string => typeof link === "string") : []);
const linkLevel = (link: string): string => topicCodeParts(link)?.levelName ?? "";
const testedIn = (topics: readonly Rec[]): Map<string, boolean> => new Map(topics.map((topic) => [String(topic.code), topic.tested === true]));
const why = (above: boolean, tested: boolean | undefined): BrokenLink["why"] | null =>
  !above ? "order" : tested === undefined ? "missing" : tested ? null : "untested";

/**
 * Each link of `others` into the level, by any of `levelNames` (its name now, and the name of its latest snapshot when it
 * was renamed since), that breaks the rule against `mine` at `position`, in the order of `others`.
 */
export function linksFromAbove(others: readonly FrozenOther[], levelNames: readonly string[], position: number, mine: readonly { code: string; tested: boolean }[]): BrokenLink[] {
  const tested = new Map(mine.map((topic) => [topic.code, topic.tested]));
  const names = new Set(levelNames);
  return others.flatMap((level) =>
    level.topics.flatMap((topic) => linksOf(topic).filter((link) => names.has(linkLevel(link))).flatMap((link) => {
      const broken = why(level.position > position, tested.get(link));
      return broken ? [{ levelName: level.levelName, code: String(topic.code), link, why: broken }] : [];
    })),
  );
}

/** The names of the other frozen levels that a link of level `levelName` may use for them. */
export function frozenNames(others: readonly FrozenOther[], levelName: string): Set<string> {
  const names = new Set(others.flatMap((level) => level.names));
  names.delete(levelName);
  return names;
}

/**
 * Each link of `topics` (of level `levelName` at `position`) into another frozen level that breaks the rule, in the
 * order of `topics`; the link's `levelName` is the frozen level it points to.
 */
export function linksIntoFrozen(topics: readonly Rec[], levelName: string, position: number, others: readonly FrozenOther[]): BrokenLink[] {
  const frozen = frozenNames(others, levelName);
  return topics.flatMap((topic) => linksOf(topic).filter((link) => frozen.has(linkLevel(link))).flatMap((link) =>
    others.filter((level) => level.names.includes(linkLevel(link))).flatMap((level) => {
      const broken = why(level.position < position, testedIn(level.topics).get(link));
      return broken ? [{ levelName: level.levelName, code: String(topic.code), link, why: broken }] : [];
    })));
}

/** The level name in a snapshot's level header item ({ level: { name } }), as a list of none or one. */
export function frozenHeaderName(header: unknown): string[] {
  const level = header && typeof header === "object" ? (header as Rec).level : undefined;
  const name = level && typeof level === "object" ? (level as Rec).name : undefined;
  return typeof name === "string" ? [name] : [];
}
