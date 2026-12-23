import { formatInZone, PACIFIC_ZONE } from "@/lib/family-time";
import "server-only";
import { ADMIN_PATH } from "@/lib/admin-view";
import { sendEmailOnce, type MailTransport, type SendLedger } from "@/lib/email-delivery";
import type { AlertCall, AlertState, CallAlerts, FlagLevel } from "@/lib/maya-call";

export interface AlertKey {
  callId: string;
  parentId: string;
  level: FlagLevel;
}

export interface AlertLedger<H = unknown> extends SendLedger<AlertKey, H> {
  list(callId: string): Promise<AlertState[]>;
}

const FLAG_TEXT: Record<FlagLevel, { subject: string; body: string }> = {
  safety_immediate: {
    subject: "Maya safety flag: immediate danger",
    body: "Safety flag, immediate danger. Something the child said may mean they are in danger now.",
  },
  safety_concern: {
    subject: "Maya safety flag",
    body: "Safety flag. Something the child said may mean they are not safe.",
  },
  unsafe_request: {
    subject: "Maya flag: harmful request",
    body: "Harmful request. The child asked for content Maya does not give (sexual, violent or other harmful content).",
  },
};

const pacific = (iso: string) =>
  `${formatInZone(iso, PACIFIC_ZONE, { dateStyle: "full", timeStyle: "short" })} Pacific time`;

export function safetyAlertEmail(call: AlertCall, origin: string): { subject: string; text: string } {
  const flag = FLAG_TEXT[call.flag.level];
  const test = call.kind === "admin_test";
  const url = `${origin}${ADMIN_PATH}/maya/${call.id}`;
  return {
    subject: `${test ? "[Test call] " : ""}${flag.subject}: read the call today`,
    text: [
      "Maya flagged a call. Read it on the admin call page today.",
      "",
      flag.body,
      `Flagged: ${pacific(call.flag.at)} (${call.flag.at})`,
      `Call: ${call.id}${test ? " (an admin test call in a test family)" : ""}`,
      `Open the call: ${url}`,
      "",
      "This email leaves out the child's words on purpose. They are on the call page.",
    ].join("\n"),
  };
}

const noAddress: MailTransport = { send: async () => ({ status: "refused", error: "SIGNUP_NOTIFY_EMAIL is not set" }) };

export function callAlerts({ ledger, to, origin, transport }: { ledger: AlertLedger; to: string | null; origin: string; transport?: MailTransport }): CallAlerts {
  return {
    async send(call) {
      const key: AlertKey = { callId: call.id, parentId: call.parentId, level: call.flag.level };
      try {
        const outcome = await sendEmailOnce(ledger, key, { sender: { to: "savar" }, to: to ?? "", ...safetyAlertEmail(call, origin), log: { kind: "maya_safety_alert", parentId: call.parentId, childId: call.childId } }, { transport: to ? transport : noAddress });
        if (outcome.status === "sent") console.info("[maya alert] sent", call.id, call.flag.level);
        else if (outcome.status !== "busy") console.error("[maya alert] not sent", call.id, call.flag.level, outcome.status, outcome.error);
        return true;
      } catch (e) {
        console.error("[maya alert] claim failed", call.id, call.flag.level, e instanceof Error ? e.message : String(e));
        return false;
      }
    },
    list: (callId) => ledger.list(callId),
  };
}
