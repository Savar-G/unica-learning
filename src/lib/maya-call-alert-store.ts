import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { AlertKey, AlertLedger } from "@/lib/maya-call-alert";
import { SENDING_MS, shownAlert, type AlertState } from "@/lib/maya-call";

type Row = Database["public"]["Tables"]["maya_call_alerts"]["Row"];
type Update = Database["public"]["Tables"]["maya_call_alerts"]["Update"];

interface AlertClaim {
  id: string;
  claimedAt: string;
}

export const alertState = (r: Pick<Row, "level" | "status" | "claimed_at" | "error">): AlertState => alertStateAt(r, Date.now());

export const alertStateAt = (r: Pick<Row, "level" | "status" | "claimed_at" | "error">, now: number): AlertState =>
  shownAlert({ level: r.level, status: r.status, claimedAt: r.claimed_at, error: r.error }, now);

export function mayaAlertLedger(admin: SupabaseClient<Database>): AlertLedger<AlertClaim> {
  async function write(claim: AlertClaim, fields: Update) {
    try {
      const { data, error } = await admin.from("maya_call_alerts").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", claim.id).eq("claimed_at", claim.claimedAt).select("id");
      if (error) console.error("[maya alert] row update failed", claim.id, error.message);
      else if (!data?.length) console.error("[maya alert] row update matched no row: another run holds the claim", claim.id);
    } catch (e) {
      console.error("[maya alert] row update failed", claim.id, e instanceof Error ? e.message : e);
    }
  }

  return {
    async claim(key: AlertKey) {
      const claimedAt = new Date().toISOString();
      const inserted = await admin
        .from("maya_call_alerts")
        .insert({ call_id: key.callId, parent_id: key.parentId, level: key.level, status: "sending", claimed_at: claimedAt })
        .select("id")
        .maybeSingle();
      if (!inserted.error && inserted.data) return { id: inserted.data.id, claimedAt };
      if (inserted.error?.code !== "23505") throw new Error(`maya alert claim: ${inserted.error?.message ?? "no row"}`);
      const { data, error } = await admin
        .from("maya_call_alerts")
        .update({ status: "sending", claimed_at: claimedAt, updated_at: claimedAt })
        .eq("call_id", key.callId)
        .eq("level", key.level)
        .or(`status.in.(refused,unknown),and(status.eq.sending,claimed_at.lt.${new Date(Date.parse(claimedAt) - SENDING_MS).toISOString()})`)
        .select("id");
      if (error) throw new Error(`maya alert claim: ${error.message}`);
      return data?.length ? { id: data[0].id, claimedAt } : null;
    },
    async sent(claim, emailId) {
      await write(claim, { status: "sent", email_id: emailId.slice(0, 100), error: null });
    },
    async refused(claim, error) {
      await write(claim, { status: "refused", error: error.slice(0, 500) });
    },
    async unknown(claim, error) {
      await write(claim, { status: "unknown", error: error.slice(0, 500) });
    },
    async keepCopy(claim, _key, copy) {
      await write(claim, { subject: copy.message.subject.slice(0, 500), text_body: copy.message.text.slice(0, 5000) });
    },
    async list(callId) {
      const { data, error } = await admin.from("maya_call_alerts").select("level, status, claimed_at, error").eq("call_id", callId).order("created_at");
      if (error) throw new Error(`maya alerts load: ${error.message}`);
      return (data ?? []).map((r) => alertState(r));
    },
    async listOf(callIds) {
      const { data, error } = await admin.from("maya_call_alerts").select("call_id, level, status, claimed_at, error").in("call_id", [...callIds]);
      if (error) throw new Error(`maya alerts load: ${error.message}`);
      return (data ?? []).map((r) => ({ ...alertState(r), callId: r.call_id }));
    },
  };
}
