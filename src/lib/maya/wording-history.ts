import type { WordingHistory } from "./variety";

export const MAX_WORDINGS = 600;

export interface WordingHistoryStore {
  read(childId: string): Promise<WordingHistory>;
  record(childId: string, heard: WordingHistory): Promise<void>;
}

export function mergeHistory(old: WordingHistory, heard: WordingHistory): WordingHistory {
  const merged = new Map<string, number>(Object.entries(old));
  for (const [id, at] of Object.entries(heard)) {
    if (!Number.isFinite(at)) continue;
    merged.set(id, Math.max(at, merged.get(id) ?? -Infinity));
  }
  return Object.fromEntries([...merged].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, MAX_WORDINGS));
}

export function memoryWordingHistoryStore(initial: Record<string, WordingHistory> = {}): WordingHistoryStore {
  const rows = new Map<string, WordingHistory>(Object.entries(initial).map(([id, h]) => [id, { ...h }]));
  return {
    async read(childId) {
      return { ...(rows.get(childId) ?? {}) };
    },
    async record(childId, heard) {
      rows.set(childId, mergeHistory(rows.get(childId) ?? {}, heard));
    },
  };
}
