import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, TablesUpdate } from "@/lib/database";
import type { SendLedger } from "@/lib/email-delivery";
import { saveEmailCopy } from "@/lib/email-copies";

export interface ReportEmailKey {
  report: string;
  email: "parent" | "alert";
}

export interface ReportLedger<H = unknown> extends SendLedger<ReportEmailKey, H> {
  parentEmailSent(report: string): Promise<boolean>;
}

// External (Vercel): serverless functions terminate at 300 s, setting the floor for stale-claim takeover.
export const STALE_CLAIM_MS = 10 * 60_000;

export function reportClaimTakeOver(
  key: ReportEmailKey,
  held: { claimedAt: number; emailId: string | null; unsubscribeHash: string | null },
  now: number,
): boolean {
  return key.email === "parent" && held.emailId === null && held.unsubscribeHash === null && now - held.claimedAt > STALE_CLAIM_MS;
}

export interface ReportClaim extends ReportEmailKey {
  claimedAt: string;
}

const COLUMNS = {
  parent: { at: "emailed_at", error: "email_error" },
  alert: { at: "alerted_at", error: "alert_error" },
} as const satisfies Record<string, { at: keyof ReportUpdate; error: keyof ReportUpdate }>;

type ReportUpdate = TablesUpdate<"reports">;

export function reportRowLedger(admin: SupabaseClient<Database>): ReportLedger<ReportClaim> {
  return {
    async claim(key, fields) {
      const { at } = COLUMNS[key.email];
      const claimedAt = new Date().toISOString();
      const write: ReportUpdate = { [at]: claimedAt };
      for (const [name, value] of Object.entries(fields)) {
        if (key.email !== "parent" || name !== "unsubscribe_hash") throw new Error(`claim ${at}: the report row has no claim field ${name}`);
        write.unsubscribe_hash = value;
      }
      let query = admin.from("reports").update(write).eq("id", key.report);
      query = key.email === "parent"
        ? query.is("email_id", null).or(`emailed_at.is.null,and(unsubscribe_hash.is.null,emailed_at.lt."${new Date(Date.parse(claimedAt) - STALE_CLAIM_MS).toISOString()}")`)
        : query.is(at, null);
      const { data, error } = await query.select("id");
      if (error) throw new Error(`claim ${at}: ${error.message}`);
      return (data?.length ?? 0) > 0 ? { ...key, claimedAt } : null;
    },
    async sent(claim, emailId) {
      await write(admin, claim, claim.email === "parent" ? { email_id: emailId.slice(0, 100), email_error: null } : { alert_error: null }, false);
    },
    async refused(claim, error) {
      const { at, error: column } = COLUMNS[claim.email];
      await write(admin, claim, { [at]: null, [column]: error.slice(0, 500) }, true);
    },
    async unknown(claim, error) {
      await write(admin, claim, { [COLUMNS[claim.email].error]: error.slice(0, 500) }, true);
    },
    async keepCopy(claim, key, copy) {
      const { data, error } = await admin.from("reports").select("parent_id").eq("id", key.report).maybeSingle();
      if (error || !data) return console.error("[report] copy not kept: no report row", key.report, error?.message ?? "");
      await saveEmailCopy(admin, { reportId: key.report, reportEmail: key.email }, data.parent_id, copy);
    },
    async parentEmailSent(report) {
      const { data, error } = await admin.from("reports").select("email_id").eq("id", report).maybeSingle();
      if (error) throw new Error(`report email state: ${error.message}`);
      return Boolean(data?.email_id);
    },
  };
}

async function write(admin: SupabaseClient<Database>, claim: ReportClaim, fields: ReportUpdate, guarded: boolean) {
  const columns = Object.keys(fields).join(",");
  try {
    let query = admin.from("reports").update(fields).eq("id", claim.report);
    if (guarded) query = query.eq(COLUMNS[claim.email].at, claim.claimedAt);
    const { data, error } = await query.select("id");
    if (error) console.error("[report] row update failed", claim.report, columns, error.message);
    else if (!data?.length) console.error("[report] row update matched no row: another run holds the claim, or the row is gone", claim.report, columns);
  } catch (e) {
    console.error("[report] row update failed", claim.report, columns, e instanceof Error ? e.message : e);
  }
}
