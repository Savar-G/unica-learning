import type { AlertKey, AlertLedger } from "@/lib/maya-call-alert";
import { SENDING_MS, shownAlert, type AlertState, type FlagLevel } from "@/lib/maya-call";

export interface MemoryAlertRow extends AlertState {
  callId: string;
  parentId: string;
  emailId: string | null;
  subject: string | null;
  text: string | null;
}

export function memoryAlertLedger({ now = Date.now }: { now?: () => number } = {}): AlertLedger<string> & { rows(): MemoryAlertRow[] } {
  const rows = new Map<string, MemoryAlertRow>();
  const id = (k: { callId: string; level: FlagLevel }) => `${k.callId}:${k.level}`;
  const copy = (r: MemoryAlertRow): MemoryAlertRow => ({ ...r });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return {
    async claim(key: AlertKey) {
      await tick();
      const held = rows.get(id(key));
      const at = now();
      const free = !held || held.status === "refused" || held.status === "unknown" || (held.status === "sending" && at - Date.parse(held.claimedAt) > SENDING_MS);
      if (!free) return null;
      rows.set(id(key), {
        callId: key.callId, parentId: key.parentId, level: key.level, status: "sending", claimedAt: new Date(at).toISOString(),
        error: held?.error ?? null, emailId: null, subject: held?.subject ?? null, text: held?.text ?? null,
      });
      return id(key);
    },
    async sent(h, emailId) {
      await tick();
      Object.assign(rows.get(h)!, { status: "sent", emailId, error: null });
    },
    async refused(h, error) {
      await tick();
      Object.assign(rows.get(h)!, { status: "refused", error });
    },
    async unknown(h, error) {
      await tick();
      Object.assign(rows.get(h)!, { status: "unknown", error });
    },
    async keepCopy(h, _key, kept) {
      await tick();
      Object.assign(rows.get(h)!, { subject: kept.message.subject, text: kept.message.text });
    },
    async list(callId) {
      await tick();
      return [...rows.values()].filter((r) => r.callId === callId).map(({ level, status, claimedAt, error }) => shownAlert({ level, status, claimedAt, error }, now()));
    },
    rows: () => [...rows.values()].map(copy),
  };
}
