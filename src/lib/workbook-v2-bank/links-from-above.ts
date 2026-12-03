// The builds-on links of the frozen levels above a level that a new snapshot of it would break. A link into a lower level
// must point to a tested topic of it (ladder-reader.ts), so a level frozen again must keep every topic that a frozen
// level above builds on, and keep it tested. freezeLevel, the memory store and bank_freeze_level
// (20261203211500_bank_freeze_hardening) give the same answer.
import { topicCodeParts } from "./level-names";

type Rec = Record<string, unknown>;

/** A frozen level above, with the topics of its latest snapshot. */
export interface LevelAbove { levelName: string; topics: readonly Rec[] }

/** A link of a topic above into this level whose target the new snapshot leaves untested, or does not have. */
export interface BrokenLink { levelName: string; code: string; link: string; missing: boolean }

/** Each link of `above` into level `levelName` whose target is not a tested topic of `mine`, in the order of `above`. */
export function linksFromAbove(above: readonly LevelAbove[], levelName: string, mine: readonly { code: string; tested: boolean }[]): BrokenLink[] {
  const tested = new Map(mine.map((topic) => [topic.code, topic.tested]));
  return above.flatMap((level) =>
    level.topics.flatMap((topic) =>
      (Array.isArray(topic.buildsOn) ? topic.buildsOn : [])
        .filter((link): link is string => topicCodeParts(link)?.levelName === levelName && tested.get(link) !== true)
        .map((link) => ({ levelName: level.levelName, code: String(topic.code), link, missing: !tested.has(link) })),
    ),
  );
}
