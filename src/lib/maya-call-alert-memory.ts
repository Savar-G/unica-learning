import type { AlertKey, AlertLedger } from "@/lib/maya-call-alert";
import { SENDING_MS, shownAlert, type AlertState, type FlagLevel } from "@/lib/maya-call";

export interface MemoryAlertRow extends AlertState {
  callId: string;
  parentId: string;
  emailId: string | null;
  subject: string | null;
  text: string | null;
}

interface MemoryClaim { id: string; claimedAt: string }

export function memoryAlertLedger({ now = Date.now }: { now?: () => number } = {}): AlertLedger<MemoryClaim> & { rows(): MemoryAlertRow[] } {
  const rows = new Map<string, MemoryAlertRow>();
  const id = (k: { callId: string; level: FlagLevel }) => `${k.callId}:${k.level}`;
  const copy = (r: MemoryAlertRow): MemoryAlertRow => ({ ...r });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const write = async (claim: MemoryClaim, fields: Partial<MemoryAlertRow>) => {
    await tick();
    const row = rows.get(claim.id);
    if (row?.claimedAt === claim.claimedAt) Object.assign(row, fields);
  };
  const shown = ({ level, status, claimedAt, error }: MemoryAlertRow) => shownAlert({ level, status, claimedAt, error }, now());
  return {
    async claim(key: AlertKey) {
      await tick();
      const held = rows.get(id(key));
      const at = now();
      const free = !held || held.status === "refused" || held.status === "unknown" || (held.status === "sending" && at - Date.parse(held.claimedAt) > SENDING_MS);
      if (!free) return null;
      const claimedAt = new Date(at).toISOString();
      rows.set(id(key), {
        callId: key.callId, parentId: key.parentId, level: key.level, status: "sending", claimedAt,
        error: held?.error ?? null, emailId: null, subject: held?.subject ?? null, text: held?.text ?? null,
      });
      return { id: id(key), claimedAt };
    },
    sent: (claim, emailId) => write(claim, { status: "sent", emailId, error: null }),
    refused: (claim, error) => write(claim, { status: "refused", error }),
    unknown: (claim, error) => write(claim, { status: "unknown", error }),
    keepCopy: (claim, _key, kept) => write(claim, { subject: kept.message.subject, text: kept.message.text }),
    async list(callId) {
      await tick();
      return [...rows.values()].filter((r) => r.callId === callId).map(shown);
    },
    async listOf(callIds) {
      await tick();
      return [...rows.values()].filter((r) => callIds.includes(r.callId)).map((r) => ({ ...shown(r), callId: r.callId }));
    },
    rows: () => [...rows.values()].map(copy),
  };
}
