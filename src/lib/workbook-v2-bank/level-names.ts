// The names of the v2 levels and their order in the ladder (UNI-335). Numbered levels are 1 to 99 (Savar, 2026-11-24);
// Calc 1 and Calc 2 come after Level 12, at ladder places 13 and 14 (Savar, 2026-12-03). Every place that reads a level
// name, orders levels or reads a topic code ("12-20", "Calc 1-20") uses this file. bank_level_place in migration
// 20261203190000_calc_level_names holds the same rule in SQL.

const NUMBERED = /^[1-9]\d?$/;
/** The levels that have a name and no number, each with its place in the ladder. */
const NAMED_LEVELS: ReadonlyMap<string, number> = new Map([["Calc 1", 13], ["Calc 2", 14]]);
const TOPIC_CODE = /^([1-9]\d?|Calc [12])-([1-9]\d?)$/;

/** The words of the level name rule, for refusals. */
export const LEVEL_NAME_RULE = "a number from 1 to 99, Calc 1 or Calc 2";

/** The place of a level in the ladder: Level n at n, Calc 1 at 13 and Calc 2 at 14. Null for a name that is not a level. */
export function ladderPosition(name: string): number | null {
  if (NUMBERED.test(name)) return Number(name);
  return NAMED_LEVELS.get(name) ?? null;
}

export const isLevelName = (name: string): boolean => ladderPosition(name) !== null;

/** The number of a numbered level, as `workbooks.levels` holds it; null for Calc 1 and Calc 2, which have none. */
export const levelNumber = (name: string): number | null => (NUMBERED.test(name) ? Number(name) : null);

/**
 * The level name of a v2 book or allocation: its own name (workbooks.level_name, which Calc 1 and Calc 2 books always
 * have), or else the number of its one level. Null unless the name is a level that agrees with the levels: a numbered
 * level is their one number, and a level with no number has none.
 */
export function bookLevelName(levels: readonly number[], levelName?: string | null): string | null {
  const name = typeof levelName === "string" ? levelName : levels.length === 1 ? String(levels[0]) : null;
  if (name === null || !isLevelName(name)) return null;
  const number = levelNumber(name);
  return (number === null ? levels.length === 0 : levels.length === 1 && levels[0] === number) ? name : null;
}

/** How a parent sees a level: "Level 7", or the name of a level that has no number, such as "Calc 1". */
export const levelLabel = (name: string): string => (NUMBERED.test(name) ? `Level ${name}` : name);

/** The level name and the topic number (from 1) of a topic code such as "12-20" or "Calc 1-20", or null. */
export function topicCodeParts(code: unknown): { levelName: string; topic: number } | null {
  const match = typeof code === "string" ? TOPIC_CODE.exec(code) : null;
  return match ? { levelName: match[1], topic: Number(match[2]) } : null;
}

/** Whether the topic `link` comes before topic `topic` of level `levelName` in the ladder. */
export function comesBefore(link: { levelName: string; topic: number }, levelName: string, topic: number): boolean {
  if (link.levelName === levelName) return link.topic < topic;
  const [from, to] = [ladderPosition(link.levelName), ladderPosition(levelName)];
  return from !== null && to !== null && from < to;
}
