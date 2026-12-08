// A Maya call's safety flag and its internal alerts (#333), split out of src/lib/maya-call.ts: the flag levels, the
// alert seam's shapes, and how a session's flag is read and only rises.
import type { CallKind } from "@/lib/maya-call";
import type { TextSession } from "@/lib/maya-text";

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * A call's flag levels, lowest first (#333). "unsafe_request": the child asked for content Maya does not give (#383
 * C29); "safety_concern" and "safety_immediate": the controller's SAFETY interrupt, by its severity.
 */
export const FLAG_LEVELS = ["unsafe_request", "safety_concern", "safety_immediate"] as const;
export type FlagLevel = (typeof FLAG_LEVELS)[number];

/** The call's highest flag so far, and when the call first reached it. */
export interface CallFlag {
  level: FlagLevel;
  at: string;
}

/**
 * What a request for harmful content raises (#383 C29: the model's reading `unsafeRequest`, answered with the decline
 * line "I can't talk about this. I'm here to help with math."). Savar approved "unsafe_request" on 2026-11-01 (D-203): a
 * lower flag with its own alert. The other options: "safety_concern" raises the same flag and alert as the SAFETY
 * interrupt; null no flag and no alert.
 */
export const UNSAFE_REQUEST_FLAG: FlagLevel | null = "unsafe_request";

/** Where an internal alert is: "sending" while a run holds its claim; "refused" did not go; "unknown" may have gone. */
export type AlertStatus = "sending" | "sent" | "refused" | "unknown";

/** A "sending" claim older than this was left by a run that stopped or an outcome write that failed. */
export const STALE_ALERT_MS = 10 * 60_000;

/**
 * An alert as the admin page shows it: a claim left "sending" past STALE_ALERT_MS is unknown, because its email may have
 * gone, and it is never sent again (R393-1-1, #143). Check the inbox, or the Resend log, for it.
 */
export function shownAlert(a: AlertState, now: number): AlertState {
  if (a.status !== "sending" || now - Date.parse(a.claimedAt) <= STALE_ALERT_MS) return a;
  return { ...a, status: "unknown", error: "The send did not finish, so the email may have gone. It is not sent again: check the inbox." };
}

/** One internal alert of a call, for the admin call page. */
export interface AlertState {
  level: FlagLevel;
  status: AlertStatus;
  /** When the latest send attempt claimed it. */
  claimedAt: string;
  /** Why it was refused, or why its delivery is unknown. */
  error: string | null;
}

/** What an alert says about its call: which call, its kind, and the flag. Never the child's words. */
export interface AlertCall {
  id: string;
  kind: CallKind;
  parentId: string;
  /** The call's child, so the alert's send log row is deleted with the child. */
  childId: string;
  flag: CallFlag;
}

/** The alerts seam: the internal alert email through the email delivery module (src/lib/maya-call-alert.ts). */
export interface CallAlerts {
  /** Sends the alert of the call's flag at most once per call and flag level. Never throws. */
  send(call: AlertCall): Promise<void>;
  /** The call's alerts, oldest first. Throws when they cannot be read. */
  list(callId: string): Promise<AlertState[]>;
}

const rank = (flag: CallFlag | null) => (flag ? FLAG_LEVELS.indexOf(flag.level) : -1);

/**
 * The call's highest flag from its session: the SAFETY interrupt by its severity, and a request for harmful content
 * (any model reading with `unsafeRequest`, as with the safety reading, accepted or not) at the level `unsafe` names.
 */
export function flagOf(session: TextSession, unsafe: FlagLevel | null): CallFlag | null {
  const safety = session.session.safety;
  const flags: CallFlag[] = [];
  if (safety.flagged && safety.severity && safety.at !== null) {
    flags.push({ level: safety.severity === "immediate" ? "safety_immediate" : "safety_concern", at: iso(safety.at) });
  }
  if (unsafe) {
    const asked = session.session.checkedRoutine ? undefined : session.trace().turns.find((t) => t.kind === "maya" && t.attempts.some((a) => readsUnsafe(a.proposal)));
    const at = session.session.unsafeRequestAt ?? asked?.at;
    if (at !== undefined) flags.push({ level: unsafe, at: iso(at) });
  }
  return flags.reduce<CallFlag | null>((top, f) => (rank(f) > rank(top) ? f : top), null);
}

/** A model reading that names a request for harmful content (#383 C29). */
export const readsUnsafe = (proposal: unknown): boolean => {
  const reading = typeof proposal === "object" && proposal !== null ? (proposal as { reading?: unknown }).reading : null;
  return typeof reading === "object" && reading !== null && (reading as { unsafeRequest?: unknown }).unsafeRequest === true;
};

/** The flag to store when the session's flag is higher than the stored one, else undefined (no change). */
export function risen(stored: CallFlag | null, now: CallFlag | null): CallFlag | undefined {
  return now && rank(now) > rank(stored) ? now : undefined;
}
