import { formatInZone, PACIFIC_ZONE } from "@/lib/family-time";
import "server-only";
import { createHash } from "node:crypto";
import { ADMIN_PATH } from "@/lib/admin-view";
import { sendEmailOnce, type MailTransport, type SendLedger } from "@/lib/email-delivery";
import { FLAG_LEVELS, type AlertCall, type AlertState, type FlagLevel, type OwedAlerts } from "@/lib/maya-call";

export interface AlertKey {
  callId: string;
  parentId: string;
  level: FlagLevel;
}

export interface AlertLedger<H = unknown> extends SendLedger<AlertKey, H> {
  list(callId: string): Promise<AlertState[]>;
  listOf(callIds: readonly string[]): Promise<(AlertState & { callId: string })[]>;
}

const READ_TODAY = "Maya flagged a call. Read it on the admin call page today.";

const FLAG_TEXT: Record<FlagLevel, { subject: string; act: string; body: string }> = {
  safety_immediate: {
    subject: "Maya safety flag: immediate danger: read the call now",
    act: "URGENT. Maya flagged a call. Read it on the admin call page now. Do not leave it for later today.",
    body: "Safety flag, immediate danger. Something the child said may mean they are in danger now.",
  },
  safety_concern: {
    subject: "Maya safety flag: read the call today",
    act: READ_TODAY,
    body: "Safety flag. Something the child said may mean they are not safe.",
  },
  unsafe_request: {
    subject: "Maya flag: harmful request: read the call today",
    act: READ_TODAY,
    body: "Harmful request. The child asked for content Maya does not give (sexual, violent or other harmful content).",
  },
};

const pacific = (iso: string) =>
  `${formatInZone(iso, PACIFIC_ZONE, { dateStyle: "full", timeStyle: "short" })} Pacific time`;

export function safetyAlertEmail(call: AlertCall, origin: string): { subject: string; text: string } {
  const flag = FLAG_TEXT[call.flag.level];
  const test = call.kind === "admin_test";
  const path = `${ADMIN_PATH}/maya/${call.id}`;
  return {
    subject: `${test ? "[Test call] " : ""}${flag.subject}`,
    text: [
      flag.act,
      "",
      flag.body,
      `Flagged: ${pacific(call.flag.at)} (${call.flag.at})`,
      `Call: ${call.id}${test ? " (an admin test call in a test family)" : ""}`,
      `Open the call: ${origin}${path}`,
      `If that page is not found, sign in as an admin here: ${origin}/sign-in?next=${encodeURIComponent(path)}`,
      "",
      "This email leaves out the child's words on purpose. Read them on the call page, but the child's final words may be missing there.",
    ].join("\n"),
  };
}

// External (Resend, https://resend.com/docs/dashboard/emails/idempotency-keys): the same key and body within 24 hours sends one email. The hour is in the key because Resend does not say if a failed request uses its key up.
const sendKey = (call: AlertCall, email: { subject: string; text: string }, now: number) =>
  `maya-alert/${call.id}/${call.flag.level}/${Math.max(0, Math.floor((now - Date.parse(call.flag.at)) / 3_600_000))}/${createHash("sha256").update(`${email.subject}\n${email.text}`).digest("hex").slice(0, 16)}`;

const MINUTE_MS = 60_000;
const toMinute = (at: string) => new Date(Math.floor(Date.parse(at) / MINUTE_MS) * MINUTE_MS).toISOString();

const noAddress: MailTransport = { send: async () => ({ status: "refused", error: "SIGNUP_NOTIFY_EMAIL is not set" }) };

export function callAlerts({ ledger, to, origin, transport, now = Date.now }: { ledger: AlertLedger; to: string | null; origin: string; transport?: MailTransport; now?: () => number }): OwedAlerts {
  return {
    async send(raised) {
      const call: AlertCall = { ...raised, flag: { ...raised.flag, at: toMinute(raised.flag.at) } };
      const key: AlertKey = { callId: call.id, parentId: call.parentId, level: call.flag.level };
      try {
        const email = safetyAlertEmail(call, origin);
        const outcome = await sendEmailOnce(ledger, key, { sender: { to: "savar" }, to: to ?? "", ...email, idempotencyKey: sendKey(call, email, now()), log: { kind: "maya_safety_alert", parentId: call.parentId, childId: call.childId } }, { transport: to ? transport : noAddress });
        if (outcome.status === "busy") return (await ledger.list(call.id)).some((a) => a.level === call.flag.level && a.status === "sent");
        if (outcome.status === "sent") console.info("[maya alert] sent", call.id, call.flag.level);
        else console.error("[maya alert] not sent", call.id, call.flag.level, outcome.status, outcome.error);
        return outcome.status === "sent" || !to;
      } catch (e) {
        console.error("[maya alert] claim failed", call.id, call.flag.level, e instanceof Error ? e.message : String(e));
        return false;
      }
    },
    list: (callId) => ledger.list(callId),
    async unsent(calls) {
      if (!calls.length) return [];
      const rows = await ledger.listOf(calls.map((x) => x.id));
      return calls.flatMap((call) => {
        const own = rows.filter((x) => x.callId === call.id);
        const enough = FLAG_LEVELS.slice(FLAG_LEVELS.indexOf(call.flag.level));
        if (own.some((x) => x.status === "sent" && enough.includes(x.level))) return [];
        return [{ call, triedAt: own.find((x) => x.level === call.flag.level)?.claimedAt ?? null }];
      });
    },
  };
}
