import { limitsOf } from "@/lib/maya";
import type { AlertCall, CallAlerts, CallRecord, CallSeams, MayaCalls } from "@/lib/maya-call";
import { VOICE_CALL_STALE_MS } from "@/lib/maya-voice";

export const SWEEP_GRACE_MS = 5 * 60_000;
export const SWEEP_BATCH = 20;
export const SWEEP_PAGES = 10;
export const RETRY_WINDOW_MS = 24 * 60 * 60_000;
export const SWEEP_START_MS = 25_000;
export const SWEEP_TIME_LIMIT_MS = 45_000;
export const SWEEP_PLACE_MS = 3_000;
export const ALERT_AGAIN_MS = 23 * 60 * 60_000;
export const ALERT_START_MS = 10_000;

export interface SweepCursor {
  at: string;
  id: string;
}

export type SweepKind = "live" | "unfinished";

export interface SweepPlace {
  after: SweepCursor;
  until: string;
}

export interface SweepCallSource {
  liveCalls(createdBefore: string, after: SweepCursor | null, limit: number): Promise<CallRecord[]>;
  unfinishedCalls(endedFrom: string, writtenBefore: string, after: SweepCursor | null, limit: number): Promise<CallRecord[]>;
  flaggedCalls(writtenFrom: string, limit: number): Promise<AlertCall[]>;
  readPlace(kind: SweepKind): Promise<SweepPlace | null>;
  writePlace(kind: SweepKind, place: SweepPlace | null): Promise<void>;
}

export function abandonedAt(record: Pick<CallRecord, "createdAt" | "startedAt" | "live" | "mode">): number {
  const base = Date.parse(record.startedAt ?? record.createdAt);
  const limit = record.live ? limitsOf(record.live.text.session).endAtMs : 0;
  const due = base + limit + SWEEP_GRACE_MS;
  return record.mode === "voice" && record.startedAt !== null ? Math.max(due, base + VOICE_CALL_STALE_MS) : due;
}

export function unfinished(record: Pick<CallRecord, "status" | "live" | "learningEventId" | "profileRebuiltAt" | "notePending">): boolean {
  return record.status === "ended" && (record.live !== null || record.notePending !== null || (record.learningEventId !== null && record.profileRebuiltAt === null));
}

export function sweepSeams(seams: CallSeams): CallSeams {
  return {
    ...seams,
    model: (id) => {
      const m = seams.model(id);
      return m && {
        id: m.id,
        promptVersion: m.promptVersion,
        propose: async () => {
          throw new Error("the sweep never asks the model");
        },
      };
    },
    reviewer: () => null,
  };
}

export interface SweepResult {
  due: number;
  ended: number;
  retried: number;
  conflicts: number;
  failed: number;
  left: number;
  cut: boolean;
}

export interface SweepOptions {
  calls: MayaCalls;
  source: SweepCallSource;
  alerts?: CallAlerts;
  clock(): number;
  deadline?: number;
  timeLimitMs?: number;
  dry?: boolean;
  placeTimeoutMs?: number;
}

const LATE = Symbol("late");

export async function sweepAbandonedCalls(o: SweepOptions): Promise<SweepResult> {
  const now = o.clock();
  const result: SweepResult = { due: 0, ended: 0, retried: 0, conflicts: 0, failed: 0, left: 0, cut: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeUp = o.timeLimitMs === undefined ? null : new Promise<typeof LATE>((resolve) => (timer = setTimeout(() => resolve(LATE), o.timeLimitMs)));
  const bounded = <T>(p: Promise<T>): Promise<T | typeof LATE> => (timeUp ? Promise.race([p, timeUp]) : p);

  async function end(record: CallRecord, kind: "ended" | "retried"): Promise<boolean> {
    try {
      const r = await bounded(o.calls.input(record.id, record.revision, { type: "end" }, null));
      if (r === LATE) return false;
      if (r.ok) result[kind]++;
      else if (r.error === "conflict") result.conflicts++;
      else {
        result.failed++;
        console.error("[maya sweep] call not ended", record.id, r.error);
      }
    } catch (e) {
      result.failed++;
      console.error("[maya sweep] call not ended", record.id, e instanceof Error ? e.message : String(e));
    }
    return true;
  }

  async function owedAlerts(alerts: CallAlerts): Promise<void> {
    try {
      const flagged = await bounded(o.source.flaggedCalls(new Date(now - ALERT_AGAIN_MS).toISOString(), SWEEP_BATCH * SWEEP_PAGES));
      if (flagged === LATE) return;
      for (const call of flagged) {
        if (o.clock() >= now + ALERT_START_MS) return;
        const sent = await bounded(alerts.list(call.id));
        if (sent === LATE) return;
        if (sent.some((a) => a.level === call.flag.level && a.status === "sent")) continue;
        if ((await bounded(Promise.resolve(alerts.send(call)))) === LATE) return;
      }
    } catch (e) {
      console.error("[maya sweep] alerts not read", e instanceof Error ? e.message : String(e));
    }
  }

  async function placeStep<T>(step: Promise<T>): Promise<T | typeof LATE> {
    let wait: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => (wait = setTimeout(() => reject(new Error("no answer in time")), o.placeTimeoutMs ?? SWEEP_PLACE_MS)));
    try {
      return await bounded(Promise.race([step, late]));
    } finally {
      clearTimeout(wait);
    }
  }

  async function pages(kind: SweepKind, newest: string, read: (after: SweepCursor | null) => Promise<CallRecord[]>, cursorOf: (r: CallRecord) => SweepCursor, isDue: (r: CallRecord) => boolean, counted: "ended" | "retried"): Promise<boolean> {
    let stored: SweepPlace | null = null;
    if (!o.dry) {
      try {
        const read = await placeStep(o.source.readPlace(kind));
        if (read === LATE) return false;
        stored = read;
      } catch (e) {
        console.error("[maya sweep] place not read", kind, e instanceof Error ? e.message : String(e));
      }
    }
    const until = stored?.until ?? newest;
    const keep = async (after: SweepCursor | null): Promise<boolean> => {
      const place = after && { after, until };
      if (o.dry || (place?.after.at === stored?.after.at && place?.after.id === stored?.after.id && place?.until === stored?.until)) return true;
      try {
        if ((await placeStep(o.source.writePlace(kind, place))) === LATE) return false;
        stored = place;
      } catch (e) {
        console.error("[maya sweep] place not stored", kind, e instanceof Error ? e.message : String(e));
      }
      return true;
    };
    let after = stored?.after ?? null;
    let left = false;
    for (let page = 0; page < SWEEP_PAGES; page++) {
      const rows = await bounded(read(after));
      if (rows === LATE) return false;
      for (const record of rows) {
        if (!left && Date.parse(cursorOf(record).at) > Date.parse(until)) return keep(null);
        if (!isDue(record)) continue;
        result.due++;
        if (o.dry) continue;
        if (o.deadline !== undefined && o.clock() >= o.deadline) {
          result.left++;
          left = true;
          continue;
        }
        if (!(await keep(cursorOf(record)))) return false;
        if (!(await end(record, counted))) return false;
      }
      if (rows.length < SWEEP_BATCH) {
        return left || keep(null);
      }
      after = cursorOf(rows[rows.length - 1]);
    }
    return left || keep(after);
  }

  try {
    const newest = new Date(now - SWEEP_GRACE_MS).toISOString();
    if (o.alerts && !o.dry) await owedAlerts(o.alerts);
    const live = await pages(
      "live",
      newest,
      (after) => o.source.liveCalls(newest, after, SWEEP_BATCH),
      (r) => ({ at: r.createdAt, id: r.id }),
      (r) => r.status === "live" && abandonedAt(r) <= now,
      "ended",
    );
    const finished = live && await pages(
      "unfinished",
      newest,
      (after) => o.source.unfinishedCalls(new Date(now - RETRY_WINDOW_MS).toISOString(), newest, after, SWEEP_BATCH),
      (r) => ({ at: r.endedAt ?? r.createdAt, id: r.id }),
      unfinished,
      "retried",
    );
    result.cut = !finished;
  } finally {
    clearTimeout(timer);
  }
  return result;
}
