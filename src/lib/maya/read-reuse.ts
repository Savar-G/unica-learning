import type { AnswerRead, NumbersRead } from "./numbers";

export interface ReadReuse {
  numbers: Map<string, NumbersRead>;
  answers: Map<string, { read: AnswerRead; sureApart: boolean }>;
  words: Map<string, number>;
}
export const READ_REUSE_LIMIT = 2048;

export const readReuse = (): ReadReuse => ({ numbers: new Map(), answers: new Map(), words: new Map() });

let installed: ReadReuse | null = null;
export const reuseInUse = (): ReadReuse | null => installed;

export function withReadReuse<T>(reuse: ReadReuse, run: () => T): T {
  const before = installed;
  installed = reuse;
  try {
    return run();
  } finally {
    installed = before;
  }
}

export function reuseRead<T>(map: Map<string, T>, key: string, read: () => T, copy: (value: T) => T): T {
  const kept = map.get(key);
  if (kept !== undefined) return copy(kept);
  const value = read();
  if (map.size >= READ_REUSE_LIMIT) map.clear();
  map.set(key, copy(value));
  return value;
}
