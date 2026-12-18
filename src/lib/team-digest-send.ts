import "server-only";
import { sendEmailOnceInTime, type MailTransport, type ReleasableLedger } from "@/lib/email-delivery";
import { resendTransport, TIME_LIMIT_MS } from "@/lib/email-resend";
import { buildTeamDigest, digestDay, digestPeriod, readFrom, teamDigestEmail, type TeamDigestRows } from "@/lib/team-digest";

export interface TeamDigestStore {
  read(from: number, to: number, signal?: AbortSignal): Promise<TeamDigestRows>;
  dayTaken(day: string, signal?: AbortSignal): Promise<boolean>;
  claimDay(day: string, weekly: boolean, signal?: AbortSignal): Promise<boolean>;
  sent(day: string, emailId: string, signal?: AbortSignal): Promise<void>;
  released(day: string, error: string, signal?: AbortSignal): Promise<boolean>;
  unknown(day: string, error: string, signal?: AbortSignal): Promise<void>;
  markClearTold(attemptIds: readonly string[], signal?: AbortSignal): Promise<void>;
}

export type TeamDigestResult =
  | { status: "off" | "no_address" | "too_early" | "already_sent" | "refused" | "unknown" | "sent" | "out_of_time"; weekly?: boolean }
  | { status: "failed" };

interface RunTime { now(): number; endAt: number }
const DATABASE_MS = 2_000;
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
