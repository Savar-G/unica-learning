import { loadDraft, saveDraft, type BoardHistory, type DraftStore, type SaveResult } from "@/lib/board-history";

export interface HeldLock {
  release(): void;
  owned(): boolean;
}

export interface BoardLocks {
  tryTake(name: string): Promise<HeldLock | null>;
  force?(name: string): Promise<HeldLock | null>;
}

export type BoardMessage =
  | { kind: "ask"; key: string; from: string }
  | { kind: "released"; key: string; from: string }
  | { kind: "saved"; key: string; from: string };

export interface BoardChannel {
  post(message: BoardMessage): void;
  listen(fn: (message: BoardMessage) => void): () => void;
}

export interface TabTimers {
  sleep(ms: number): Promise<void>;
}

export const boardLockName = (key: string) => `unica-board-lock:${key}`;

export const HAND_OVER_MS = 3000;

export type TabRole = "holder" | "reader";

export const OPEN_TRIES = 4;
export const OPEN_RETRY_MS = 150;

export interface BoardTab {
  role(): TabRole;
  owns(): boolean;
  stored(): BoardHistory | null;
  save(h: BoardHistory, now: number): SaveResult | { status: "reader" };
  takeOver(): Promise<boolean>;
  close(): void;
}

export interface OpenTabOptions {
  key: string;
  tabId: string;
  store: DraftStore;
  locks: BoardLocks;
  channel: BoardChannel;
  timers: TabTimers;
  onChange(role: TabRole, history: BoardHistory | null): void;
  beforeRelease?(): void;
}

export async function openBoardTab(o: OpenTabOptions): Promise<BoardTab> {
  const name = boardLockName(o.key);
  let closed = false;
  let waiting: (() => void) | null = null;
  let held: HeldLock | null = null;
  for (let tries = 0; tries < OPEN_TRIES && !held; tries++) {
    if (tries > 0) await o.timers.sleep(OPEN_RETRY_MS);
    held = await o.locks.tryTake(name);
  }
  let base = loadDraft(o.store, o.key);

  const owns = () => {
    if (held && !held.owned()) held = null;
    return held !== null && !closed;
  };

  const letGo = () => {
    o.beforeRelease?.();
    held?.release();
    held = null;
    base = loadDraft(o.store, o.key);
    o.channel.post({ kind: "released", key: o.key, from: o.tabId });
    o.onChange("reader", base);
  };

  const stop = o.channel.listen((m) => {
    if (m.key !== o.key || m.from === o.tabId || closed) return;
    if (m.kind === "ask" && owns()) letGo();
    else if (m.kind === "released") waiting?.();
    else if (m.kind === "saved" && !owns()) {
      base = loadDraft(o.store, o.key);
      o.onChange("reader", base);
    }
  });

  return {
    role: () => (owns() ? "holder" : "reader"),
    owns,
    stored: () => base,
    save(h, now) {
      if (!owns()) return { status: "reader" };
      const result = saveDraft(o.store, o.key, h, base, now);
      if (result.status !== "failed") base = result.history;
      if (result.status === "saved") o.channel.post({ kind: "saved", key: o.key, from: o.tabId });
      return result;
    },
    async takeOver() {
      if (owns()) return true;
      if (closed) return false;
      const answered = new Promise<void>((resolve) => (waiting = resolve));
      o.channel.post({ kind: "ask", key: o.key, from: o.tabId });
      await Promise.race([answered, o.timers.sleep(HAND_OVER_MS)]);
      waiting = null;
      // External (Web Locks API): releases asynchronously when a tab closes or crashes, so retry briefly during handover.
      for (let tries = 0; tries < 5 && !held && !closed; tries++) {
        held = await o.locks.tryTake(name);
        if (!held) await o.timers.sleep(100);
      }
      if (!held && !closed && o.locks.force) held = await o.locks.force(name);
      if (!held || closed) return false;
      base = loadDraft(o.store, o.key);
      o.onChange("holder", base);
      return true;
    },
    close() {
      closed = true;
      stop();
      held?.release();
      held = null;
    },
  };
}

export const LEASE_ROOT = "unica-board-lease:";
export const LEASE_SETTLE_MS = 80;

// External (Browsers): throttle or freeze timers in background tabs, so storage-based tab locks cannot use TTL heartbeats to expire active tabs.
export function leaseLocks(o: { store: DraftStore; tabId: string; timers: TabTimers }): BoardLocks {
  const read = (key: string): string | null => {
    try {
      const v = JSON.parse(o.store.read(key) ?? "null");
      return v && typeof v.tab === "string" ? v.tab : null;
    } catch {
      return null;
    }
  };
  const take = async (name: string, force: boolean): Promise<HeldLock | null> => {
    const key = `${LEASE_ROOT}${name}`;
    const holder = read(key);
    if (!force && holder !== null && holder !== o.tabId) return null;
    if (!o.store.write(key, JSON.stringify({ tab: o.tabId }))) return null;
    await o.timers.sleep(LEASE_SETTLE_MS);
    if (read(key) !== o.tabId) return null;
    let gone = false;
    return {
      owned: () => !gone && read(key) === o.tabId,
      release() {
        if (gone) return;
        gone = true;
        if (read(key) === o.tabId) o.store.remove(key);
      },
    };
  };
  return { tryTake: (name) => take(name, false), force: (name) => take(name, true) };
}
