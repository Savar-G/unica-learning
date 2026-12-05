import "server-only";
import { sendEmailOnceInTime, type MailTransport, type ReleasableLedger } from "@/lib/email-delivery";
import { resendTransport, TIME_LIMIT_MS } from "@/lib/email-resend";
import { buildTeamDigest, digestDay, digestPeriod, readFrom, teamDigestEmail, type TeamDigestRows } from "@/lib/team-digest";

// Sends the team's daily digest (docs/team-digest.md). The reminders run calls `runTeamDigest` on every pass (every 15 minutes).
// From 7 a.m. Pacific, once per Pacific day, one email goes to SIGNUP_NOTIFY_EMAIL. The day is claimed in public.team_digest_days
// through the delivery module (send key: the day): a refused send gives the claim back, so the next run tries again; an unknown
// outcome keeps it, and nothing sends that day's email again.
// R7 (UNI-324): the Clear section is a queue. Only after a "sent" result are the listed Clear tests marked told
// (team_notified_at); a refused or unknown send, the switch off, or the rows a capped read left out stay queued.

/** The store seam: the database in production (src/lib/team-digest-store.ts), memory in tests (src/lib/team-digest-memory.ts). */
export interface TeamDigestStore {
  /** Every row the digest needs, from `from` up to `to` (instants), and the current states. */
  read(from: number, to: number, signal?: AbortSignal): Promise<TeamDigestRows>;
  /** Whether a run already claimed the day: a cheap check, so the runs after the send read nothing more. The claim still decides. */
  dayTaken(day: string, signal?: AbortSignal): Promise<boolean>;
  /** Claims the day. False: another run holds it, or its email went or may have gone. */
  claimDay(day: string, weekly: boolean, signal?: AbortSignal): Promise<boolean>;
  /** The email went. Never throws. */
  sent(day: string, emailId: string, signal?: AbortSignal): Promise<void>;
  /** The email did not go: true when the day was given back. Never throws. */
  released(day: string, error: string, signal?: AbortSignal): Promise<boolean>;
  /** The email may have gone: the day stays claimed. Never throws. */
  unknown(day: string, error: string, signal?: AbortSignal): Promise<void>;
  /** The digest that listed these Clear tests was sent: mark exactly them told. A failure is logged, and they come again. Never throws. */
  markClearTold(attemptIds: readonly string[], signal?: AbortSignal): Promise<void>;
}

export type TeamDigestResult =
  | { status: "off" | "no_address" | "too_early" | "already_sent" | "refused" | "unknown" | "sent" | "out_of_time"; weekly?: boolean }
  | { status: "failed" };

interface RunTime { now(): number; endAt: number }
const DATABASE_MS = 2_000;
/** The reads run in parallel; together they get this long. */
const READ_MS = 15_000;
const SEND_ROOM_MS = TIME_LIMIT_MS + DATABASE_MS;
const OUT_OF_TIME = new Error("team_digest_out_of_time");

async function inTime<T>(call: (signal?: AbortSignal) => Promise<T>, time: RunTime | undefined, limit: number, reserve = 0): Promise<T> {
  if (!time) return call();
  const room = Math.min(limit, time.endAt - time.now() - reserve);
  if (room <= 0) throw OUT_OF_TIME;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(OUT_OF_TIME); controller.abort(); }, room);
  });
  try { return await Promise.race([call(controller.signal), stopped]); }
  finally { clearTimeout(timer); }
}

function dayLedger(store: TeamDigestStore, weekly: boolean, time?: RunTime): ReleasableLedger<string, string> {
  return {
    claim: async (day) => (await inTime((signal) => store.claimDay(day, weekly, signal), time, DATABASE_MS, SEND_ROOM_MS)) ? day : null,
    sent: (day, emailId) => inTime((signal) => store.sent(day, emailId, signal), time, DATABASE_MS),
    refused: async (day, error) => { await inTime((signal) => store.released(day, error, signal), time, DATABASE_MS); },
    unknown: (day, error) => inTime((signal) => store.unknown(day, error, signal), time, DATABASE_MS),
    release: (day) => inTime((signal) => store.released(day, "The send did not start: the time ran out", signal), time, DATABASE_MS),
  };
}

/** After a sent digest. Out of time or failed: logged, and the tests come in the next digest (a repeat is acceptable, a lost notice is not). */
async function markClearTold(store: TeamDigestStore, ids: string[], time?: RunTime) {
  if (!ids.length) return;
  try { await inTime((signal) => store.markClearTold(ids, signal), time, DATABASE_MS); }
  catch (e) { console.error("[team digest] Clear tests not marked told; they come again in the next digest", e === OUT_OF_TIME ? "out of time" : e instanceof Error ? e.message : "failed"); }
}

export async function runTeamDigest(
  store: TeamDigestStore,
  now: number,
  { enabled, to, origin, transport = resendTransport(), time }: { enabled: string | null | undefined; to: string | null | undefined; origin: string; transport?: MailTransport; time?: RunTime },
): Promise<TeamDigestResult> {
  // TEAM_DIGEST_EMAIL_ENABLED: only the exact value "on" sends; unset or anything else reads nothing and sends nothing.
  if (enabled !== "on") return { status: "off" };
  const address = to?.trim();
  if (!address) {
    console.error("[team digest] SIGNUP_NOTIFY_EMAIL is not set; no email");
    return { status: "no_address" };
  }
  const { day, due } = digestDay(now);
  if (!due) return { status: "too_early" };
  const mayStart = () => !time || time.endAt - time.now() >= SEND_ROOM_MS;
  if (!mayStart()) return { status: "out_of_time" };
  const period = digestPeriod(day);
  const weekly = !!period.week;
  try {
    if (await inTime((signal) => store.dayTaken(day, signal), time, DATABASE_MS, SEND_ROOM_MS)) return { status: "already_sent" };
    const rows = await inTime((signal) => store.read(readFrom(period), period.to, signal), time, READ_MS, SEND_ROOM_MS);
    if (!mayStart()) return { status: "out_of_time" };
    const message = { sender: { to: "savar" } as const, to: address, ...teamDigestEmail(buildTeamDigest(rows, period), origin), log: { kind: "team_digest" as const } };
    const controller = new AbortController();
    const timer = time ? setTimeout(() => controller.abort(), Math.max(0, time.endAt - time.now() - DATABASE_MS)) : undefined;
    try {
      const bounded: MailTransport = { send: (m, options) => transport.send(m, { ...options, signal: controller.signal }) };
      // Every Clear test this run read, taken before the send: the listed real families' tests, and the test and admin
      // families' tests that are never listed. All are marked after a sent digest, so test families never fill the queue.
      const readClear = rows.clearTests.map((c) => c.attemptId);
      const outcome = await sendEmailOnceInTime(dayLedger(store, weekly, time), day, message, { transport: bounded, inTime: mayStart });
      if (outcome.status === "busy") return { status: "already_sent" };
      if (outcome.status === "not_sent") return { status: "out_of_time", weekly };
      if (outcome.status === "sent") await markClearTold(store, readClear, time);
      return { status: outcome.status, weekly };
    } finally { clearTimeout(timer); }
  } catch (e) {
    if (e === OUT_OF_TIME) return { status: "out_of_time" };
    throw e;
  }
}
