import type { PinClaim, PinPolicy, PinStore, ResetClaim } from "@/lib/parent-pin";

export interface MemoryPinRow {
  parentId: string;
  hash: string;
  failedAttempts: number;
  lockedUntil: number | null;
  resetFailedAttempts?: number;
  resetLockedUntil?: number | null;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

export function memoryPinStore(initial: MemoryPinRow[] = []): PinStore & { rows(): MemoryPinRow[] } {
  const rows = initial.map((r) => ({ ...r }));
  const find = (parentId: string) => rows.find((r) => r.parentId === parentId);
  return {
    rows: () => rows.map((r) => ({ ...r })),
    async has(parentId) {
      await tick();
      return !!find(parentId);
    },
    async create(parentId, hash) {
      await tick();
      if (find(parentId)) return false;
      rows.push({ parentId, hash, failedAttempts: 0, lockedUntil: null });
      return true;
    },
    async replace(parentId, oldHash, newHash) {
      await tick();
      const row = find(parentId);
      if (!row || row.hash !== oldHash) return false;
      Object.assign(row, { hash: newHash, failedAttempts: 0, lockedUntil: null });
      return true;
    },
    async claim(parentId, now, policy: PinPolicy): Promise<PinClaim> {
      await tick();
      const row = find(parentId);
      if (!row) return { kind: "none" };
      if (row.lockedUntil !== null) {
        if (row.lockedUntil > now) return { kind: "locked", until: row.lockedUntil };
        row.failedAttempts = 0;
        row.lockedUntil = null;
      }
      row.failedAttempts += 1;
      if (row.failedAttempts >= policy.maxAttempts) row.lockedUntil = now + policy.lockMs;
      return { kind: "open", hash: row.hash, attemptsLeft: Math.max(0, policy.maxAttempts - row.failedAttempts), lockedUntil: row.lockedUntil };
    },
    async clear(parentId, hash) {
      await tick();
      const row = find(parentId);
      if (row && row.hash === hash) Object.assign(row, { failedAttempts: 0, lockedUntil: null });
    },
    async claimReset(parentId, now, policy: PinPolicy): Promise<ResetClaim> {
      await tick();
      const row = find(parentId);
      if (!row) return { kind: "none" };
      if (row.resetLockedUntil != null) {
        if (row.resetLockedUntil > now) return { kind: "locked", until: row.resetLockedUntil };
        row.resetFailedAttempts = 0;
        row.resetLockedUntil = null;
      }
      row.resetFailedAttempts = (row.resetFailedAttempts ?? 0) + 1;
      if (row.resetFailedAttempts >= policy.maxAttempts) row.resetLockedUntil = now + policy.lockMs;
      return { kind: "open", attemptsLeft: Math.max(0, policy.maxAttempts - row.resetFailedAttempts), lockedUntil: row.resetLockedUntil ?? null };
    },
    async reset(parentId, hash) {
      await tick();
      const fresh = { hash, failedAttempts: 0, lockedUntil: null, resetFailedAttempts: 0, resetLockedUntil: null };
      const row = find(parentId);
      if (row) Object.assign(row, fresh);
      else rows.push({ parentId, ...fresh });
    },
  };
}
