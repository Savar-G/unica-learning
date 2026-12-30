import { limitsOf } from "@/lib/maya";
import type { AlertCall, CallRecord, CallSeams, MayaCalls, OwedAlerts } from "@/lib/maya-call";
import { VOICE_CALL_STALE_MS } from "@/lib/maya-voice";

export const SWEEP_GRACE_MS = 5 * 60_000;
export const SWEEP_BATCH = 20;
export const SWEEP_PAGES = 10;
export const RETRY_WINDOW_MS = 24 * 60 * 60_000;
export const SWEEP_START_MS = 25_000;
export const SWEEP_TIME_LIMIT_MS = 45_000;
export const SWEEP_PLACE_MS = 3_000;
export const ALERT_AGAIN_MS = 23 * 60 * 60_000;
export const ALERT_READ_MS = 15_000;
export const ALERT_READ_LIMIT_MS = 30_000;
const ALERT_LEAST_READ_MS = 5_000;
export const ALERT_SEND_MS = 10_000;
export const ALERT_PAGE = 100;
const SWEEP_EVERY_MS = 15 * 60_000;

export interface SweepCursor {
  at: string;
  id: string;
}

export type SweepKind = "live" | "unfinished";

export interface SweepPlace {
  after: SweepCursor;
  until: string;
}

type SweepCall = Pick<CallRecord, "id" | "revision" | "status" | "createdAt">;
type LiveSweepCall = SweepCall & Pick<CallRecord, "startedAt" | "mode"> & { endAtMs: number | null };
type UnfinishedSweepCall = SweepCall & Pick<CallRecord, "endedAt">;
type FlaggedCall = AlertCall & { voiceEndSavedAt?: string };

export interface SweepCallSource {
  liveCalls(createdBefore: string, after: SweepCursor | null, limit: number): Promise<LiveSweepCall[]>;
  unfinishedCalls(endedFrom: string, writtenBefore: string, after: SweepCursor | null, limit: number): Promise<UnfinishedSweepCall[]>;
  flaggedCalls(writtenFrom: string, after: string | null, limit: number): Promise<FlaggedCall[]>;
  readPlace(kind: SweepKind): Promise<SweepPlace | null>;
  writePlace(kind: SweepKind, place: SweepPlace | null): Promise<void>;
}

export function liveSweepCall({ id, revision, status, createdAt, startedAt, mode, live }: CallRecord): LiveSweepCall {
  return { id, revision, status, createdAt, startedAt, mode, endAtMs: live ? limitsOf(live.text.session).endAtMs : 0 };
}

export function abandonedAt(record: LiveSweepCall): number {
  if (record.endAtMs === null) throw new Error("maya live calls: missing saved session");
  const base = Date.parse(record.startedAt ?? record.createdAt);
  const due = base + record.endAtMs + SWEEP_GRACE_MS;
  return record.mode === "voice" && record.startedAt !== null ? Math.max(due, base + VOICE_CALL_STALE_MS) : due;
}

export function unfinished(record: Pick<CallRecord, "status" | "live" | "learningEventId" | "profileRebuiltAt" | "notePending">): boolean {
  return record.status === "ended" && (record.live !== null || record.notePending !== null || (record.learningEventId !== null && record.profileRebuiltAt === null));
}

export function sweepSeams(seams: CallSeams, sendTimeoutMs = ALERT_SEND_MS): CallSeams {
  let slow = false;
  return {
    ...seams,
    alerts: {
      ...seams.alerts,
      send: async (call) => {
        if (slow) return false;
        try {
          return await inTime(Promise.resolve(seams.alerts.send(call)), sendTimeoutMs);
        } catch {
          slow = true;
          return false;
        }
      },
    },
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
  alerts?: OwedAlerts;
  clock(): number;
  deadline?: number;
  timeLimitMs?: number;
  dry?: boolean;
  placeTimeoutMs?: number;
  sendTimeoutMs?: number;
}

const LATE = Symbol("late");

async function inTime<T>(step: Promise<T>, ms: number): Promise<T> {
  let wait: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (wait = setTimeout(() => reject(new Error("no answer in time")), ms)));
  try {
    return await Promise.race([step, late]);
  } finally {
    clearTimeout(wait);
  }
}

const GOLDEN = (Math.sqrt(5) - 1) / 2;
const startId = (now: number) => `${Math.floor(((Math.floor(now / SWEEP_EVERY_MS) * GOLDEN) % 1) * 2 ** 32).toString(16).padStart(8, "0")}-0000-0000-0000-000000000000`;

export async function sweepAbandonedCalls(o: SweepOptions): Promise<SweepResult> {
  const now = o.clock();
  const result: SweepResult = { due: 0, ended: 0, retried: 0, conflicts: 0, failed: 0, left: 0, cut: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeUp = o.timeLimitMs === undefined ? null : new Promise<typeof LATE>((resolve) => (timer = setTimeout(() => resolve(LATE), o.timeLimitMs)));
  const bounded = <T>(p: Promise<T>): Promise<T | typeof LATE> => (timeUp ? Promise.race([p, timeUp]) : p);

  async function end(record: SweepCall, kind: "ended" | "retried"): Promise<boolean> {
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

  async function owedAlerts(alerts: OwedAlerts): Promise<void> {
    const owed: Awaited<ReturnType<OwedAlerts["unsent"]>> = [];
    const from = new Date(now - ALERT_AGAIN_MS).toISOString();
    const start = startId(now);
    const maybeReading = (x: FlaggedCall) => x.flag.level !== "safety_immediate" && x.voiceEndSavedAt !== undefined && Date.parse(x.voiceEndSavedAt) > now - SWEEP_GRACE_MS;
    const left = () => now + (owed.length ? ALERT_READ_MS : ALERT_READ_LIMIT_MS) - o.clock();
    try {
      for (let after: string | null = start, again = false; left() > 0;) {
        const flagged: FlaggedCall[] = await inTime(o.source.flaggedCalls(from, after, ALERT_PAGE), left());
        const ours = again ? flagged.filter((x) => x.id <= start) : flagged;
        const waits = new Set(ours.filter(maybeReading).map((x) => x.id));
        if (ours.length) owed.push(...(await inTime(alerts.unsent(ours), Math.max(ALERT_LEAST_READ_MS, left()))).filter((x) => x.triedAt !== null || !waits.has(x.call.id)));
        const last = flagged.at(-1);
        if (last && flagged.length === ALERT_PAGE && !(again && last.id > start)) after = last.id;
        else if (again) break;
        else [after, again] = [null, true];
      }
    } catch (e) {
      console.error("[maya sweep] alerts not read", e instanceof Error ? e.message : String(e));
    }
    const triedAt = (x: (typeof owed)[number]) => (x.triedAt === null ? 0 : Date.parse(x.triedAt));
    for (const { call } of owed.sort((a, b) => triedAt(a) - triedAt(b) || Date.parse(a.call.flag.at) - Date.parse(b.call.flag.at))) {
      try {
        if ((await bounded(inTime(Promise.resolve(alerts.send(call)), o.sendTimeoutMs ?? ALERT_SEND_MS))) === LATE) return;
      } catch (e) {
        console.error("[maya sweep] alert not sent", call.id, e instanceof Error ? e.message : String(e));
      }
    }
  }

  const placeStep = <T>(step: Promise<T>) => bounded(inTime(step, o.placeTimeoutMs ?? SWEEP_PLACE_MS));

  async function pages<T extends SweepCall>(
    kind: SweepKind,
    newest: string,
    read: (after: SweepCursor | null) => Promise<T[]>,
    cursorOf: (r: T) => SweepCursor,
    isDue: (r: T) => boolean,
    counted: "ended" | "retried",
  ): Promise<boolean> {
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

  const alerting = o.alerts && !o.dry ? owedAlerts(o.alerts) : null;
  try {
    const newest = new Date(now - SWEEP_GRACE_MS).toISOString();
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
      (r) => r.status === "ended",
      "retried",
    );
    result.cut = !finished;
  } finally {
    if (alerting) await bounded(alerting);
    clearTimeout(timer);
  }
  return result;
}
