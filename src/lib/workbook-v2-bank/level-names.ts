const NUMBERED = /^[1-9]\d?$/;
const NAMED_LEVELS: ReadonlyMap<string, number> = new Map([["Calc 1", 13], ["Calc 2", 14]]);
const TOPIC_CODE = /^([1-9]\d?|Calc [12])-([1-9]\d?)$/;

export const LEVEL_NAME_RULE = "a number from 1 to 99, Calc 1 or Calc 2";

export function ladderPosition(name: string): number | null {
  if (NUMBERED.test(name)) return Number(name);
  return NAMED_LEVELS.get(name) ?? null;
}

export const isLevelName = (name: string): boolean => ladderPosition(name) !== null;

export const levelNumber = (name: string): number | null => (NUMBERED.test(name) ? Number(name) : null);

export function bookLevelName(levels: readonly number[], levelName?: string | null): string | null {
  const name = typeof levelName === "string" ? levelName : levels.length === 1 ? String(levels[0]) : null;
  if (name === null || !isLevelName(name)) return null;
  const number = levelNumber(name);
  return (number === null ? levels.length === 0 : levels.length === 1 && levels[0] === number) ? name : null;
}

export const levelLabel = (name: string): string => (NUMBERED.test(name) ? `Level ${name}` : name);

export function topicCodeParts(code: unknown): { levelName: string; topic: number } | null {
  const match = typeof code === "string" ? TOPIC_CODE.exec(code) : null;
  return match ? { levelName: match[1], topic: Number(match[2]) } : null;
}

export function comesBefore(link: { levelName: string; topic: number }, levelName: string, topic: number): boolean {
  if (link.levelName === levelName) return link.topic < topic;
  const [from, to] = [ladderPosition(link.levelName), ladderPosition(levelName)];
  return from !== null && to !== null && from < to;
}
