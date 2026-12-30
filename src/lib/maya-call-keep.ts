const FIRST_WAIT_MS = 200;
const MOST_WAIT_MS = 5_000;
const TRY_MS = 10_000;
export const KEEP_TRYING_MS = 120_000;

type Write = () => Promise<unknown>;

export interface SafetyWrites {
  track(work: Promise<void>): Promise<void>;
  answered<T>(ask: () => Promise<T>, ms?: number): Promise<T>;
  untilStored(write: Write): Promise<boolean>;
  settled(): Promise<void>;
}

export function safetyWrites({ after, clock, failed }: { after(ms: number, run: () => void): () => void; clock(): number; failed(): void }): SafetyWrites {
  const open = new Set<Promise<void>>();
  const answered = async <T>(ask: () => Promise<T>, ms = TRY_MS): Promise<T> => {
    let cancel = () => {};
    const late = new Promise<never>((_, reject) => { cancel = after(ms, () => reject(new Error("the storage did not answer"))); });
    try { return await Promise.race([ask(), late]); } finally { cancel(); }
  };
  return {
    answered,
    track(work) {
      const kept = work.finally(() => void open.delete(kept));
      open.add(kept);
      return kept;
    },
    async untilStored(write) {
      const until = clock() + KEEP_TRYING_MS;
      for (let wait = FIRST_WAIT_MS; ; wait = Math.min(wait * 2, MOST_WAIT_MS)) {
        const started = clock();
        try { if ((await answered(write)) !== false) return true; } catch { }
        if (started >= until) break;
        await new Promise<void>((resolve) => { after(Math.min(wait, Math.max(0, until - clock())), resolve); });
      }
      failed();
      return false;
    },
    async settled() { while (open.size) await Promise.allSettled([...open]); },
  };
}

export function withWords(kept: readonly string[] | null | undefined, words: readonly string[], most: number): string[] {
  const old = kept ?? [];
  const from = old.length - words.length;
  const stored = from >= 0 && words.every((w, i) => old[from + i] === w);
  return stored ? [...old] : [...old, ...words].slice(-most);
}
