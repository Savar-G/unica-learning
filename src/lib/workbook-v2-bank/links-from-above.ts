// The one direction rule of builds-on links between two frozen levels, read from both ends: a link `source -> target`
// between two frozen levels that are not retired needs position(target) < position(source) on the ladder (never the
// level names), and a tested topic `target` in the target level's latest snapshot. freezeLevel, the memory store and
// bank_freeze_level (20261204001500_bank_freeze_hardening_v4) give the same answer for the links of other frozen levels
// into the level (linksFromAbove: by its name now and the name of its latest snapshot) and for the level's own links into
// other frozen levels (linksIntoFrozen: by their name now and the name of their latest snapshot). A link into a level with
// no frozen snapshot keeps the order of level names (ladder.ts). linksBrokenByEdit reads the same rule for a position or
// status edit of a frozen level (bank_write_level, 20261204170500_bank_write_level_frozen_links_guard, with the own-link fix
// of 20261204193500_assessment_v2_resume_limit_and_bank_guard).
import { topicCodeParts } from "./level-names";

type Rec = Record<string, unknown>;

/** Another frozen level: its name, the names a link may use for it, its place on the ladder and its latest topics. */
export interface FrozenOther { levelName: string; names: readonly string[]; position: number; topics: readonly Rec[] }

/** A link that breaks the rule: from a level not above its target, or to a topic missing or untested. */
export interface BrokenLink { levelName: string; code: string; link: string; why: "order" | "missing" | "untested" | "retired" }

const linksOf = (topic: Rec): string[] => (Array.isArray(topic.buildsOn) ? topic.buildsOn.filter((link): link is string => typeof link === "string") : []);
const linkLevel = (link: string): string => topicCodeParts(link)?.levelName ?? "";
const testedIn = (topics: readonly Rec[]): Map<string, boolean> => new Map(topics.map((topic) => [String(topic.code), topic.tested === true]));
const why = (above: boolean, tested: boolean | undefined): BrokenLink["why"] | null =>
  !above ? "order" : tested === undefined ? "missing" : tested ? null : "untested";

/** Each link of `others` into the level, by any of `levelNames`, with the place of the level it comes from. */
function linksInto(others: readonly FrozenOther[], levelNames: readonly string[]): { levelName: string; position: number; code: string; link: string }[] {
  const names = new Set(levelNames);
  return others.flatMap((level) => level.topics.flatMap((topic) => linksOf(topic).filter((link) => names.has(linkLevel(link)))
    .map((link) => ({ levelName: level.levelName, position: level.position, code: String(topic.code), link }))));
}

/**
 * Each link of `others` into the level, by any of `levelNames` (its name now, and the name of its latest snapshot when it
 * was renamed since), that breaks the rule against `mine` at `position`, in the order of `others`.
 */
export function linksFromAbove(others: readonly FrozenOther[], levelNames: readonly string[], position: number, mine: readonly { code: string; tested: boolean }[]): BrokenLink[] {
  const tested = new Map(mine.map((topic) => [topic.code, topic.tested]));
  return linksInto(others, levelNames).flatMap(({ position: from, ...link }) => {
    const broken = why(from > position, tested.get(link.link));
    return broken ? [{ ...link, why: broken }] : [];
  });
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
  return linksIntoNamed(topics, position, others, frozenNames(others, levelName));
}

/** Each link of `topics` (at `position`) into a level of `others` by one of `frozen`, that breaks the rule. */
function linksIntoNamed(topics: readonly Rec[], position: number, others: readonly FrozenOther[], frozen: ReadonlySet<string>): BrokenLink[] {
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

/** A frozen level's place and whether it is retired, before and after an edit of its row. */
export interface LevelPlace { position: number; retired: boolean }

/**
 * The frozen builds-on links that an edit of a frozen level's place or state breaks: `own` links of the level into other
 * frozen levels, and links of `others` into it. `level` holds every name a link of another level may use for it (its
 * name now, the name the edit gives it, the name in its latest snapshot), the name in its latest snapshot's header
 * (`selfSnapshotName`) and the topics of that snapshot; `others` are the other frozen levels that are not retired. A link
 * of the level's own snapshot is a link to itself only when it names `selfSnapshotName`, the name it was frozen under:
 * every other link is matched against every other frozen level by that level's name now or its latest snapshot's name,
 * even when a rename since gave this level the same name. Retiring the level breaks every link into it. Moving it breaks a link that no longer
 * points down the ladder, either way. Bringing it back from retired also needs each linked topic to be tested in the
 * latest snapshot of the level it points to.
 */
export function linksBrokenByEdit(level: { levelName: string; names: readonly string[]; selfSnapshotName: string | null; topics: readonly Rec[] }, others: readonly FrozenOther[], from: LevelPlace, to: LevelPlace): { own: BrokenLink[]; others: BrokenLink[] } {
  if (to.retired) {
    return { own: [], others: from.retired ? [] : linksInto(others, level.names).map(({ levelName, code, link }) => ({ levelName, code, link, why: "retired" })) };
  }
  if (!from.retired && from.position === to.position) return { own: [], others: [] };
  const kept = (broken: BrokenLink) => from.retired || broken.why === "order";
  const outgoing = level.topics.map((topic) => ({ ...topic, buildsOn: linksOf(topic).filter((link) => linkLevel(link) !== level.selfSnapshotName) }));
  const mine = level.topics.map((topic) => ({ code: String(topic.code), tested: topic.tested === true }));
  return {
    own: linksIntoNamed(outgoing, to.position, others, new Set(others.flatMap((other) => other.names))).filter(kept),
    others: linksFromAbove(others, level.names, to.position, mine).filter(kept),
  };
}
