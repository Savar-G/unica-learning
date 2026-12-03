// The builds-on links of the other frozen levels into a level that a new snapshot of it would break. A link into a lower
// level must point to a tested topic of it (ladder-reader.ts), so a level frozen again must keep every topic that another
// frozen level builds on, and keep it tested, wherever either level is on the ladder now (a level can be moved). freezeLevel,
// the memory store and bank_freeze_level (20261203235000_bank_freeze_hardening_v3) give the same answer, for links into
// the level's name now and the name of its latest snapshot.
import { topicCodeParts } from "./level-names";

type Rec = Record<string, unknown>;

/** Another frozen level, with the topics of its latest snapshot. */
export interface LevelAbove { levelName: string; topics: readonly Rec[] }

/** A link of a topic above into this level whose target the new snapshot leaves untested, or does not have. */
export interface BrokenLink { levelName: string; code: string; link: string; missing: boolean }

/**
 * Each link of `above` into the level, by any of `levelNames` (its name now, and the name of its latest snapshot when it
 * was renamed since), whose target is not a tested topic of `mine`, in the order of `above`.
 */
export function linksFromAbove(above: readonly LevelAbove[], levelNames: readonly string[], mine: readonly { code: string; tested: boolean }[]): BrokenLink[] {
  const tested = new Map(mine.map((topic) => [topic.code, topic.tested]));
  const names = new Set(levelNames);
  return above.flatMap((level) =>
    level.topics.flatMap((topic) =>
      (Array.isArray(topic.buildsOn) ? topic.buildsOn : [])
        .filter((link): link is string => names.has(topicCodeParts(link)?.levelName ?? "") && tested.get(link) !== true)
        .map((link) => ({ levelName: level.levelName, code: String(topic.code), link, missing: !tested.has(link) })),
    ),
  );
}

/** The level name in a snapshot's level header item ({ level: { name } }), as a list of none or one. */
export function frozenHeaderName(header: unknown): string[] {
  const level = header && typeof header === "object" ? (header as Rec).level : undefined;
  const name = level && typeof level === "object" ? (level as Rec).name : undefined;
  return typeof name === "string" ? [name] : [];
}
