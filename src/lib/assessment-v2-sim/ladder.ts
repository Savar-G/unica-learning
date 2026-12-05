// The invented ladder of the UNI-305 prototype (placement_sim_v15): 12 levels of 20 topics "L<n>.t<i>" (i from 0), in
// three groups of 7, 7 and 6 topics that end at the key topics 6, 13 and 19. UNI-311 runs the launch bars on it; A26
// swaps in the real frozen levels.
import type { Ladder } from "@/lib/assessment-v2";

export const LEVELS = 12;
export const TOPICS_PER_LEVEL = 20;
/** Past the last topic of the top level: the start of a Clear. */
export const TOP = LEVELS * TOPICS_PER_LEVEL;
export const KEY_INDICES: readonly number[] = [6, 13, 19];
const GROUPS: readonly (readonly [number, number])[] = [[0, 6], [7, 13], [14, 19]];

/** The most questions a test may ask on one key topic, and on any other topic (the question-count ceiling). */
export const MOST_ON_KEY = 15;
export const MOST_ON_OTHER = 8;

export const topicId = (t: number) => `L${Math.floor(t / TOPICS_PER_LEVEL) + 1}.t${t % TOPICS_PER_LEVEL}`;
export const isKey = (t: number) => KEY_INDICES.includes(t % TOPICS_PER_LEVEL);

/**
 * The topics topic t builds on, in link order: the same topic one level down, then the key topic of the group before
 * (in the level below for a first group). At most two; none below Level 1.
 */
export function buildsOn(t: number): number[] {
  const index = t % TOPICS_PER_LEVEL;
  const level = Math.floor(t / TOPICS_PER_LEVEL);
  const group = GROUPS.findIndex(([from, to]) => index >= from && index <= to);
  const previousKey = group > 0 ? level * TOPICS_PER_LEVEL + GROUPS[group - 1][1] : (level - 1) * TOPICS_PER_LEVEL + GROUPS[2][1];
  return [t - TOPICS_PER_LEVEL, previousKey].filter((link, i, all) => link >= 0 && all.indexOf(link) === i);
}

/**
 * The ladder, every topic tested. Each topic holds one question more than the ceiling allows, so a test that breaks the
 * ceiling is served the extra question and counted, instead of stopping on an empty bank.
 */
export function inventedLadder(): Ladder {
  return Array.from({ length: LEVELS }, (_, level) => {
    const id = `L${level + 1}`;
    return {
      id,
      name: String(level + 1),
      groups: GROUPS.map(([from, to]) => ({
        id: `${id}.g${from}`,
        topics: Array.from({ length: to - from + 1 }, (_, n) => {
          const t = level * TOPICS_PER_LEVEL + from + n;
          const key = isKey(t);
          const id = topicId(t);
          return {
            id,
            key,
            tested: true,
            buildsOn: buildsOn(t).map(topicId),
            questions: Array.from({ length: (key ? MOST_ON_KEY : MOST_ON_OTHER) + 1 }, (_, q) => ({ id: `${id}.q${q}`, prompt: `${id} prompt ${q}` })),
          };
        }),
      })),
    };
  });
}

const INDEX = new Map(Array.from({ length: TOP }, (_, t) => [topicId(t), t]));

/** The line number of a topic id on the ladder. */
export function topicIndex(id: string): number {
  const t = INDEX.get(id);
  if (t === undefined) throw new Error(`Topic ${id} is not on the invented ladder.`);
  return t;
}
